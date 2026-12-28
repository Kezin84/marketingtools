// Đọc và gửi tin nhắn Messenger, Instagram hoặc WhatsApp của MỘT nick cá nhân. Worker chạy mỗi nick một tiến trình
// và nói chuyện qua stdin/stdout, mỗi dòng một JSON. Không mở cổng mạng nào.
package main

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/util/dbutil"
	_ "golang.org/x/crypto/x509roots/fallback"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/bridgeconfig"
	"maunium.net/go/mautrix/bridgev2/commands"
	"maunium.net/go/mautrix/bridgev2/provisionutil"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	_ "modernc.org/sqlite"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/metaid"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
)

const protocolVersion = 1

type request struct {
	ID     int64           `json:"id"`
	Method string          `json:"method"`
	Params json.RawMessage `json:"params"`
}

type app struct {
	*hub
	conn      bridgev2.NetworkConnector
	outLock   sync.Mutex
	loginLock sync.Mutex
	login     bridgev2.LoginProcess
	linkLock  sync.Mutex
	linking   *linkJob // lần xin mã liên kết đang chờ quét
	presence  presence
	phone     *phone
}

func (a *app) write(v any) {
	data, err := json.Marshal(v)
	if err != nil {
		return
	}
	a.outLock.Lock()
	defer a.outLock.Unlock()
	_, _ = os.Stdout.Write(append(data, '\n'))
}

// Termux không có /etc/resolv.conf nên Go không biết hỏi tên miền ở đâu
func fixDNS() {
	if _, err := os.Stat("/etc/resolv.conf"); err == nil {
		return
	}
	servers := []string{}
	if data, err := os.ReadFile(filepath.Join(os.Getenv("PREFIX"), "etc/resolv.conf")); err == nil {
		for _, line := range strings.Split(string(data), "\n") {
			if f := strings.Fields(line); len(f) >= 2 && f[0] == "nameserver" {
				servers = append(servers, f[1])
			}
		}
	}
	servers = append(servers, "1.1.1.1", "8.8.8.8")
	var turn int
	var lock sync.Mutex
	net.DefaultResolver = &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		lock.Lock()
		server := servers[turn%len(servers)]
		turn++
		lock.Unlock()
		return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, network, net.JoinHostPort(server, "53"))
	}}
}

func openSession(path string) (*sql.DB, *dbutil.Database, error) {
	raw, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(10000)&_pragma=synchronous(NORMAL)&_txlock=immediate")
	if err != nil {
		return nil, nil, err
	}
	raw.SetMaxOpenConns(4)
	db, err := dbutil.NewWithDB(raw, "sqlite3")
	return raw, db, err
}

var reconnectAfter = 3 * time.Minute

func newBridge(db *dbutil.Database, log zerolog.Logger, h *hub, network bridgev2.NetworkConnector, proxy string) *bridgev2.Bridge {
	cfg := &bridgeconfig.BridgeConfig{
		CommandPrefix:         "\x00telehub",
		PrivateChatPortalMeta: true,
		PortalEventBuffer:     64,
		BridgeNotices:         true,
		BridgeMute:            true,
		Permissions:           bridgeconfig.PermissionConfig{string(meID): &bridgeconfig.PermissionLevelUser},
		Proxy:                 bridgeconfig.ProxyConfig{URL: proxy},
		Backfill: bridgeconfig.BackfillConfig{
			Enabled: true, MaxInitialMessages: 30, MaxCatchupMessages: 200, UnreadHoursThreshold: 72,
			Queue: bridgeconfig.BackfillQueueConfig{Enabled: true, BatchSize: 50, BatchDelay: 20, MaxBatches: 4},
		},
	}
	// Gặp mã lỗi lạ là thư viện nằm im. Riêng Instagram chỉ cần rớt mạng đúng lúc đang nối cũng vậy, nên phải bật tự nối lại.
	cfg.UnknownErrorAutoReconnect, cfg.UnknownErrorMaxAutoReconnects = reconnectAfter, 20
	if !current.linked {
		cfg.UnknownErrorMaxAutoReconnects = 480 // cỡ một ngày, đủ cho lúc điện thoại mất mạng lâu
	}
	return bridgev2.NewBridge("", db, log, cfg, h, network, commands.NewProcessor)
}

func newMeta() (bridgev2.NetworkConnector, error) {
	conn := &connector.MetaConnector{}
	if err := yaml.Unmarshal([]byte(connector.ExampleConfig), &conn.Config); err != nil {
		return nil, err
	}
	// Có proxy thì mọi thứ phải qua proxy, kể cả ảnh và tin mã hóa
	conn.Config.ProxyMedia, conn.Config.ProxyE2EE, conn.Config.ProxyOther = true, true, true
	conn.Config.E2EEBackfill = true
	conn.Config.MarketplaceSpace = false
	conn.Config.ThreadBackfill.BatchCount = 3
	conn.Config.ThreadBackfill.BatchDelay = 5 * time.Second
	return conn, nil
}

func run(conn bridgev2.NetworkConnector) error {
	dir, proxy := os.Getenv("TELEHUB_FB_DIR"), os.Getenv("TELEHUB_FB_PROXY")
	if dir == "" {
		return errors.New("thiếu TELEHUB_FB_DIR")
	}
	fixDNS()
	mediaDir := filepath.Join(dir, "media")
	if err := os.MkdirAll(mediaDir, 0o700); err != nil {
		return err
	}
	inbox, err := openStore(filepath.Join(dir, "inbox.db"))
	if err != nil {
		return err
	}
	defer inbox.db.Close()

	raw, db, err := openSession(filepath.Join(dir, "session.db"))
	if err != nil {
		return err
	}
	defer db.Close()

	log := zerolog.New(os.Stderr).With().Timestamp().Logger().Level(zerolog.InfoLevel)
	if os.Getenv("TELEHUB_FB_DEBUG") == "1" {
		log = log.Level(zerolog.DebugLevel)
	}
	zerolog.DefaultContextLogger = &log

	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	if proxy != "" {
		u, err := url.Parse(proxy)
		if err != nil {
			return errors.New("proxy không hợp lệ")
		}
		transport.Proxy = http.ProxyURL(u)
	}

	a := &app{conn: conn}
	a.phone = &phone{app: a}
	a.hub = &hub{db: inbox, mediaDir: mediaDir, emit: a.write, hasHistory: a.hasHistory, ringing: a.phone.rings, http: &http.Client{Transport: transport, Timeout: 2 * time.Minute}}
	if err = a.pruneMedia(); err != nil {
		return err
	}

	br := newBridge(db, log, a.hub, a.conn, proxy)
	conn.(bridgev2.DirectMediableNetwork).SetUseDirectMedia()
	if limited, ok := conn.(bridgev2.MaxFileSizeingNetwork); ok {
		limited.SetMaxFileSize(maxFileSize)
	}

	ctx, stop := signal.NotifyContext(log.WithContext(context.Background()), syscall.SIGTERM, syscall.SIGINT)
	defer stop()
	if user, err := existingLogin(raw); err == nil {
		self = user
	}
	if current.linked {
		watchNewClients(a.phone)
	}
	if err = br.Start(ctx); err != nil {
		return err
	}
	defer br.StopWithTimeout(8 * time.Second)
	defer a.phone.close()
	a.refreshSelf()
	a.write(map[string]any{"event": "ready", "version": protocolVersion, "loggedIn": self != "", "uid": self})

	if current.linked {
		go a.watchHistory(ctx)
	}
	go a.runPresence(ctx)

	lines := make(chan []byte)
	go func() {
		defer close(lines)
		sc := bufio.NewScanner(os.Stdin)
		sc.Buffer(make([]byte, 64<<10), 4<<20)
		for sc.Scan() {
			lines <- append([]byte(nil), sc.Bytes()...)
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return nil
		case line, ok := <-lines:
			if !ok {
				return nil // worker đã tắt
			}
			var req request
			if json.Unmarshal(line, &req) != nil {
				continue
			}
			if req.Method == "call-media" {
				a.phone.fromPage(req.Params)
				continue
			}
			go func() {
				rctx, cancel := context.WithTimeout(log.WithContext(context.Background()), 3*time.Minute)
				defer cancel()
				result, err := a.handle(rctx, &req)
				if err != nil {
					var coded bridgev2.RespError
					errors.As(err, &coded)
					a.write(map[string]any{"id": req.ID, "error": err.Error(), "code": coded.ErrCode})
				} else {
					a.write(map[string]any{"id": req.ID, "result": result})
				}
			}()
		}
	}
}

func existingLogin(db *sql.DB) (uid string, err error) {
	err = db.QueryRow(`SELECT id FROM user_login LIMIT 1`).Scan(&uid)
	return
}

// Ảnh và tệp hơn 30 ngày không mở thì bỏ cho nhẹ máy, trừ ảnh đại diện đang dùng
func (h *hub) pruneMedia() error {
	rows, err := h.db.db.Query("SELECT avatar FROM profiles UNION SELECT avatar FROM rooms")
	if err != nil {
		return err
	}
	keep := map[string]bool{}
	for rows.Next() {
		var uri string
		if err = rows.Scan(&uri); err == nil {
			keep[filepath.Base(h.mediaPath(uri))] = true
		}
	}
	if err = rows.Close(); err != nil {
		return err
	}
	entries, err := os.ReadDir(h.mediaDir)
	for _, e := range entries {
		info, infoErr := e.Info()
		if infoErr == nil && !keep[e.Name()] && time.Since(info.ModTime()) > 30*24*time.Hour {
			_ = os.Remove(filepath.Join(h.mediaDir, e.Name()))
		}
	}
	return err
}

// Ghi âm: dài bao nhiêu mili giây, và độ cao từng cột sóng âm từ 0 tới 255
type voice struct {
	MS   int   `json:"ms"`
	Wave []int `json:"wave"`
}

type params struct {
	Cookies map[string]string `json:"cookies"`
	PIN     string            `json:"pin"`
	Chat    string            `json:"chat"`
	Before  int64             `json:"before"`
	BeforeI string            `json:"beforeId"`
	Limit   int               `json:"limit"`
	Text    string            `json:"text"`
	ReplyTo string            `json:"replyTo"`
	File    string            `json:"file"`
	Name    string            `json:"name"`
	Mime    string            `json:"mime"`
	Message string            `json:"message"`
	User    string            `json:"user"`
	Query   string            `json:"query"`
	Emoji   string            `json:"emoji"`
	Media   string            `json:"media"`
	Seen    bool              `json:"seen"`
	All     bool              `json:"all"`
	// Người được tag trong tin
	Mentions []mention `json:"mentions"`
	// Nhãn dán và GIF
	URL     string   `json:"url"`
	Sticker *sticker `json:"sticker"`
	GIF     bool     `json:"gif"`
	// Có thì gửi như tin thoại, không phải tệp đính kèm
	Voice   *voice   `json:"voice"`
	Width   int      `json:"width"`
	Height  int      `json:"height"`
	// Liên kết WhatsApp
	Phone  string   `json:"phone"`
	Ref    string   `json:"ref"`    // để worker biết sự kiện thuộc lần xin mã nào
	Expect string   `json:"expect"` // đăng nhập lại: chỉ nhận đúng số này
	Known  []string `json:"known"`  // các số đã có trong app
	// Gọi WhatsApp
	Call   string `json:"call"`
	Action string `json:"action"`
	Video  bool   `json:"video"`
	On     bool   `json:"on"`
	// Link mời vào nhóm WhatsApp
	Join bool `json:"join"`
}

func (a *app) handle(ctx context.Context, req *request) (result any, err error) {
	defer func() {
		if v := recover(); v != nil {
			a.br.Log.Error().Any("panic", v).Str("method", req.Method).Msg("Panic")
			err = errors.New("lỗi bên trong phần tin nhắn cá nhân")
		}
	}()
	var p params
	if len(req.Params) > 0 {
		if err = json.Unmarshal(req.Params, &p); err != nil {
			return nil, err
		}
	}
	switch req.Method {
	case "login":
		return a.doLogin(ctx, p.Cookies)
	case "link":
		return a.link(ctx, &p)
	case "cancel-link":
		a.cancelLink()
		return nil, nil
	case "unlink":
		return nil, a.unlink(ctx)
	case "pin":
		return a.doPIN(ctx, p.PIN)
	case "state":
		a.emitState()
		return nil, nil
	case "chats":
		return a.db.chats(time.Now().UnixMilli())
	case "messages":
		return a.db.messages(p.Chat, p.Before, p.BeforeI, min(max(p.Limit, 1), 100))
	case "members":
		return a.members(ctx, p.Chat)
	case "message":
		return a.db.message(p.Message)
	case "sticker-packs":
		return a.stickerPacks(ctx)
	case "sticker-pack":
		return a.stickerPack(ctx, p.URL)
	case "search":
		return a.search(ctx, p.Query)
	case "open":
		return a.open(ctx, p.User)
	case "rename":
		return nil, a.rename(ctx, p.Chat, p.Name)
	case "group":
		return a.groupLink(ctx, p.Query, p.Join)
	case "send":
		return a.send(ctx, &p)
	case "react":
		return nil, a.react(ctx, &p)
	case "remove":
		return nil, a.remove(ctx, &p)
	case "read":
		return nil, a.read(ctx, &p)
	case "call":
		return nil, a.phone.start(ctx, p.Call, p.Chat, p.Video)
	case "call-do":
		return nil, a.phone.do(p.Call, p.Action, p.On)
	case "presence":
		return a.getPresence(ctx, p.Chat)
	case "media":
		path, mimeType, name, err := a.media(ctx, p.Media)
		if err != nil {
			return nil, err
		}
		return map[string]string{"path": path, "mime": mimeType, "name": name}, nil
	}
	return nil, fmt.Errorf("không có lệnh %q", req.Method)
}

func (a *app) meta() *metaid.UserLoginMetadata {
	for _, login := range a.br.GetAllCachedUserLogins() {
		if meta, ok := login.Metadata.(*metaid.UserLoginMetadata); ok {
			return meta
		}
	}
	return nil
}

func (a *app) hasHistory() bool {
	if client := a.whatsapp(); client != nil {
		meta, ok := client.UserLogin.Metadata.(*waid.UserLoginMetadata)
		return ok && hasWhatsAppHistory(meta)
	}
	meta := a.meta()
	return meta != nil && meta.HistoryDevice != nil
}

func (a *app) doLogin(ctx context.Context, cookies map[string]string) (any, error) {
	a.loginLock.Lock()
	defer a.loginLock.Unlock()
	user, err := a.br.GetUserByMXID(ctx, meID)
	if err != nil {
		return nil, err
	}
	if meta := a.meta(); meta != nil {
		meta.HistorySkipped = false // lần trước chưa có bản sao lưu thì nay vẫn được nhập PIN lại
	}
	login, err := a.conn.CreateLogin(ctx, user, current.flow)
	if err != nil {
		return nil, err
	}
	if _, err = login.Start(ctx); err != nil {
		return nil, err
	}
	step, err := login.(bridgev2.LoginProcessCookies).SubmitCookies(ctx, cookies)
	if err != nil {
		return nil, err
	}
	// Đăng nhập đã xong. Bước còn lại, nếu có, chỉ là hỏi mã PIN để đọc tin mã hóa cũ.
	a.login = nil
	if step.Type != bridgev2.LoginStepTypeComplete {
		a.login = login
	}
	for _, l := range a.br.GetAllCachedUserLogins() {
		self = string(l.ID)
	}
	return map[string]any{"uid": self, "needPin": a.login != nil}, nil
}

// Mỗi lần gọi chỉ thử mã PIN đúng một lần: sai quá số lần cho phép là Facebook khóa.
// Kết quả: ok, wrong (kèm số lần còn lại), no-backup, not-ready, failed.
func (a *app) doPIN(ctx context.Context, pin string) (any, error) {
	a.loginLock.Lock()
	defer a.loginLock.Unlock()
	login, ok := a.login.(bridgev2.LoginProcessUserInput)
	if !ok {
		return nil, errors.New("chưa tới bước nhập mã PIN")
	}
	if len(pin) != 6 || strings.Trim(pin, "0123456789") != "" {
		return nil, errors.New("mã PIN phải đúng 6 chữ số")
	}
	outcome := func(name string, left int) (any, error) {
		return map[string]any{"outcome": name, "attemptsLeft": left}, nil
	}
	step, err := login.SubmitUserInput(ctx, map[string]string{"history": "restore"})
	if err != nil {
		return nil, err
	}
	asked := step.StepID == "fi.mau.meta.history_pin"
	if asked {
		if step, err = login.SubmitUserInput(ctx, map[string]string{"pin": pin}); err != nil {
			return nil, err
		}
	}
	switch {
	case step.Type == bridgev2.LoginStepTypeComplete:
		a.login = nil
		a.emitState()
		if a.hasHistory() {
			return outcome("ok", -1)
		} else if asked {
			return outcome("failed", -1)
		}
		return outcome("no-backup", -1)
	case step.StepID == "fi.mau.meta.history_pin":
		if left, ok := step.Instructions.Params["attempts"].(int64); ok {
			return outcome("wrong", int(left))
		}
		return outcome("failed", -1)
	default:
		return outcome("not-ready", -1)
	}
}

func (a *app) queue(ctx context.Context, evt *event.Event) error {
	res := a.br.QueueMatrixEvent(a.br.Log.WithContext(context.WithoutCancel(ctx)), evt)
	return res.Error
}

// Mở cuộc trò chuyện riêng với một người theo UID, kể cả người chưa từng nhắn.
func (a *app) open(ctx context.Context, user string) (any, error) {
	if !validUser(user) {
		return nil, errors.New("người nhận không hợp lệ")
	}
	if isMe(ghostPrefix + strings.TrimPrefix(user, "+") + ":" + domain) {
		return nil, errors.New("đây là chính nick này")
	}
	logins := a.br.GetAllCachedUserLogins()
	if len(logins) == 0 {
		return nil, bridgev2.ErrNotLoggedIn
	}
	res, err := provisionutil.ResolveIdentifier(ctx, logins[0], user, true)
	if err != nil {
		return nil, err
	}
	if res == nil || res.DMRoomID == "" {
		return nil, errors.New("không mở được cuộc trò chuyện với người này")
	}
	name := res.Name
	if res.Ghost != nil {
		name = res.Ghost.Name // tên chỉ có sau khi phòng được tạo
	}
	return map[string]string{"chat": string(res.DMRoomID), "name": name}, nil
}

func (a *app) send(ctx context.Context, p *params) (any, error) {
	text := strings.TrimSpace(p.Text)
	if text == "" && p.File == "" {
		return nil, errors.New("tin nhắn trống")
	}
	content := &event.MessageEventContent{MsgType: event.MsgText, Body: text}
	kind := event.EventMessage
	if p.File != "" {
		f, err := os.Open(p.File)
		if err != nil {
			return nil, err
		}
		defer f.Close()
		uri, err := a.addFile(f, p.Name, p.Mime)
		if err != nil {
			return nil, err
		}
		info, err := f.Stat()
		if err != nil {
			return nil, err
		}
		content.URL, content.FileName = id.ContentURIString(uri), p.Name
		content.Info = &event.FileInfo{MimeType: p.Mime, Size: int(info.Size())}
		if text == "" {
			content.Body = p.Name
		}
		switch major, _, _ := strings.Cut(p.Mime, "/"); major {
		case "image":
			content.MsgType = event.MsgImage
			if _, err = f.Seek(0, 0); err == nil {
				if dim, _, err := image.DecodeConfig(f); err == nil {
					content.Info.Width, content.Info.Height = dim.Width, dim.Height
				}
			}
		case "video":
			content.MsgType = event.MsgVideo
		case "audio":
			content.MsgType = event.MsgAudio
		default:
			content.MsgType = event.MsgFile
		}
		if p.Voice != nil && content.MsgType == event.MsgAudio {
			content.Info.Duration = p.Voice.MS
			content.MSC3245Voice = &event.MSC3245Voice{}
			content.MSC1767Audio = &event.MSC1767Audio{Duration: p.Voice.MS, Waveform: p.Voice.Wave}
		}
		if current.linked {
			content.MsgType = whatsappKind(content.MsgType, p.Mime, text != "")
		}
		if content.Info.Width == 0 {
			content.Info.Width, content.Info.Height = p.Width, p.Height
		}
		if p.Sticker != nil {
			if kind, err = a.asSticker(ctx, content, p.Sticker); err != nil {
				return nil, err
			}
		}
		// WhatsApp gửi GIF bằng video có dấu riêng, Messenger và Instagram thì bằng ảnh GIF
		content.Info.MauGIF = p.GIF && current.linked && content.MsgType == event.MsgVideo
	}
	if len(p.Mentions) > 0 && p.File == "" {
		people, err := a.db.members(p.Chat)
		if err != nil {
			return nil, err
		}
		addMentions(content, p.Mentions, people)
	}
	if p.ReplyTo != "" {
		if a.db.roomOf(p.ReplyTo) != p.Chat {
			return nil, errors.New("không tìm thấy tin được trả lời")
		}
		content.RelatesTo = (&event.RelatesTo{}).SetReplyTo(id.EventID(p.ReplyTo))
	}
	evt := &event.Event{
		ID: newEventID(), Sender: meID, RoomID: id.RoomID(p.Chat), Type: kind,
		Timestamp: time.Now().UnixMilli(), Content: event.Content{Parsed: content},
	}
	m := toMessage(evt.RoomID, evt.ID, evt.Sender, evt.Type, content, evt.Timestamp)
	m.Status = "sending"
	if err := a.db.putMessage(m); err != nil {
		return nil, err
	}
	_ = a.db.exec(`UPDATE rooms SET read_ts=MAX(read_ts,?) WHERE id=?`, evt.Timestamp, p.Chat)
	if err := a.queue(ctx, evt); err != nil {
		_ = a.db.exec(`UPDATE messages SET status='failed', error=? WHERE id=? AND status='sending'`, err.Error(), string(evt.ID))
	}
	a.changed(evt.RoomID)
	return a.db.message(string(evt.ID))
}

func (a *app) react(ctx context.Context, p *params) error {
	room := a.db.roomOf(p.Message)
	if room == "" {
		return errors.New("không tìm thấy tin nhắn")
	}
	evt := &event.Event{ID: newEventID(), Sender: meID, RoomID: id.RoomID(room), Timestamp: time.Now().UnixMilli()}
	rows, err := a.db.db.Query(`SELECT id, sender FROM reactions WHERE target=?`, p.Message)
	if err != nil {
		return err
	}
	var old string
	for rows.Next() {
		var rid, sender string
		if err = rows.Scan(&rid, &sender); err == nil && isMe(sender) {
			old = rid
		}
	}
	rows.Close()
	if p.Emoji == "" {
		if old == "" {
			return nil
		}
		evt.Type, evt.Redacts = event.EventRedaction, id.EventID(old)
		evt.Content = event.Content{Parsed: &event.RedactionEventContent{Redacts: id.EventID(old)}}
	} else {
		evt.Type = event.EventReaction
		evt.Content = event.Content{Parsed: &event.ReactionEventContent{RelatesTo: event.RelatesTo{
			Type: event.RelAnnotation, EventID: id.EventID(p.Message), Key: p.Emoji,
		}}}
	}
	if old != "" {
		if err = a.db.exec(`DELETE FROM reactions WHERE id=?`, old); err != nil {
			return err
		}
	}
	if p.Emoji != "" {
		if err = a.save(evt.RoomID, evt.ID, meID, evt.Type, &evt.Content, evt.Timestamp); err != nil {
			return err
		}
	}
	a.changed(evt.RoomID)
	return a.queue(ctx, evt)
}

const recallTimeout = 60 * time.Second

// All = thu hồi với mọi người, không thì chỉ xóa khỏi TeleHub.
func (a *app) remove(ctx context.Context, p *params) error {
	m, err := a.db.message(p.Message)
	if err != nil {
		return errors.New("không tìm thấy tin nhắn")
	}
	if !p.All {
		if m.Status == "sending" {
			return errors.New("tin đang gửi, chờ gửi xong rồi xóa")
		}
		if err = a.db.hide(m.ID); err == nil {
			a.changed(id.RoomID(m.Room))
		}
		return err
	}
	if !m.Mine || m.Deleted || m.Status == "sending" || m.Status == "failed" {
		return errors.New("chỉ thu hồi được tin mình đã gửi")
	}
	target := id.EventID(m.ID)
	evt := &event.Event{
		ID: newEventID(), Sender: meID, RoomID: id.RoomID(m.Room), Type: event.EventRedaction, Redacts: target,
		Timestamp: time.Now().UnixMilli(), Content: event.Content{Parsed: &event.RedactionEventContent{Redacts: target}},
	}
	r := &recall{target: m.ID, done: make(chan string, 1)}
	a.recallLock.Lock()
	if a.recalls == nil {
		a.recalls = map[id.EventID]*recall{}
	}
	a.recalls[evt.ID] = r
	a.recallLock.Unlock()
	if err = a.queue(ctx, evt); err != nil {
		a.takeRecall(evt.ID)
		return err
	}
	select {
	case reason := <-r.done:
		if reason != "" {
			return fmt.Errorf("%s không thu hồi được tin này: %s", current.name, reason)
		}
		return nil
	case <-time.After(recallTimeout):
		return fmt.Errorf("chưa rõ %s đã thu hồi chưa, xem lại sau ít phút", current.name)
	}
}

// Mở xem thì chỉ xóa số tin chưa đọc trên TeleHub. Seen = báo "Đã xem" cho bên kia.
func (a *app) read(ctx context.Context, p *params) error {
	var last string
	var ts int64
	err := a.db.db.QueryRow(`SELECT id, ts FROM messages WHERE room=? AND mine=0 ORDER BY ts DESC, rowid DESC LIMIT 1`, p.Chat).Scan(&last, &ts)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	if err = a.db.exec(`UPDATE rooms SET read_ts=MAX(read_ts,?) WHERE id=?`, ts, p.Chat); err != nil {
		return err
	}
	a.changed(id.RoomID(p.Chat))
	if !p.Seen {
		return nil
	}
	receipt := event.ReceiptEventContent{}
	receipt.Set(id.EventID(last), event.ReceiptTypeRead, meID, event.ReadReceipt{Timestamp: time.Now()})
	return a.queue(ctx, &event.Event{
		RoomID: id.RoomID(p.Chat), Type: event.EphemeralEventReceipt, Content: event.Content{Parsed: &receipt},
		Mautrix: event.MautrixInfo{EventSource: event.SourceEphemeral},
	})
}

// Chạy tay một lần sau khi cài: máy này mở được dữ liệu và nối được Facebook, Instagram, WhatsApp không
func check() error {
	fixDNS()
	dir, err := os.MkdirTemp("", "fbmsg-check-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	s, err := openStore(filepath.Join(dir, "check.db"))
	if err != nil {
		return fmt.Errorf("không ghi được dữ liệu: %w", err)
	}
	_ = s.db.Close()
	for _, s := range []service{messengerService, instagramService, whatsappService} {
		resp, err := (&http.Client{Timeout: 20 * time.Second}).Get(s.home)
		if err != nil {
			return fmt.Errorf("không nối được %s: %w", s.name, err)
		}
		_ = resp.Body.Close()
	}
	return nil
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "--check" {
		if err := check(); err != nil {
			fmt.Println("LOI:", err)
			os.Exit(1)
		}
		fmt.Println("Tin nhan ca nhan: OK, phien ban", protocolVersion)
		return
	}
	err := pickService(os.Getenv("TELEHUB_PLATFORM"))
	if err == nil {
		var conn bridgev2.NetworkConnector
		if conn, err = current.setup(); err == nil {
			err = run(conn)
		}
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "Lỗi:", err)
		os.Exit(1)
	}
}
