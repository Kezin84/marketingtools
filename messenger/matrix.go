package main

import (
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"maunium.net/go/mautrix"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"maunium.net/go/mautrix/mediaproxy"
)

// mautrix-meta được viết để nối Messenger vào máy chủ Matrix. Ở đây không có máy chủ nào:
// hub đóng vai máy chủ đó và ghi thẳng tin nhắn vào file trên điện thoại.
const (
	domain      = "telehub"
	meID        = id.UserID("@me:" + domain)
	botID       = id.UserID("@bot:" + domain)
	ghostPrefix = "@fb_"
	directURI   = "mxc://direct/"
	localURI    = "mxc://local/"
	maxFileSize = 25 << 20
)

type hub struct {
	br         *bridgev2.Bridge
	db         *store
	mediaDir   string
	hasHistory func() bool
	ringing    func(room string) bool // phòng này đang có cuộc gọi đến mà web đổ chuông
	emit       func(any)
	http       *http.Client

	stateLock sync.Mutex
	state     status.BridgeState

	recallLock sync.Mutex
	recalls    map[id.EventID]*recall // lệnh thu hồi đang chờ Facebook trả lời
}

type recall struct {
	target string
	done   chan string // lý do lỗi, rỗng = đã thu hồi
}

func (h *hub) takeRecall(evtID id.EventID) *recall {
	h.recallLock.Lock()
	defer h.recallLock.Unlock()
	r := h.recalls[evtID]
	delete(h.recalls, evtID)
	return r
}

var self string // UID của nick này, có sau khi đăng nhập

func isMe(user string) bool {
	if user == string(meID) || (self != "" && user == ghostPrefix+self+":"+domain) {
		return true
	}
	alt := selfAlt.Load()
	return alt != nil && user == ghostPrefix+*alt+":"+domain
}

func randomID() string {
	buf := make([]byte, 18)
	_, _ = rand.Read(buf)
	return base64.RawURLEncoding.EncodeToString(buf)
}

// Dấu tin chuyển tiếp, do forwarded.patch thêm vào mautrix-meta
const forwardedKey = "telehub.forwarded"

func newEventID() id.EventID { return id.EventID("$" + randomID() + ":" + domain) }

var (
	_ bridgev2.MatrixConnector = (*hub)(nil)
	_ bridgev2.MatrixAPI       = (*intent)(nil)
)

func (h *hub) Init(br *bridgev2.Bridge)      { h.br = br }
func (h *hub) Start(context.Context) error   { return nil }
func (h *hub) PreStop()                      {}
func (h *hub) Stop()                         {}
func (h *hub) ServerName() string            { return domain }
func (h *hub) BotIntent() bridgev2.MatrixAPI { return &intent{h, botID} }
func (h *hub) GetCapabilities() *bridgev2.MatrixCapabilities {
	return &bridgev2.MatrixCapabilities{AutoJoinInvites: true, BatchSending: true, ArbitraryMemberChange: true}
}

func (h *hub) ParseGhostMXID(user id.UserID) (networkid.UserID, bool) {
	rest, ok := strings.CutPrefix(string(user), ghostPrefix)
	if !ok {
		return "", false
	}
	rest, ok = strings.CutSuffix(rest, ":"+domain)
	return networkid.UserID(rest), ok
}

func (h *hub) FormatGhostMXID(user networkid.UserID) id.UserID {
	return id.UserID(ghostPrefix + string(user) + ":" + domain)
}

func (h *hub) GhostIntent(user networkid.UserID) bridgev2.MatrixAPI {
	return &intent{h, h.FormatGhostMXID(user)}
}

func (h *hub) NewUserIntent(_ context.Context, user id.UserID, _ string) (bridgev2.MatrixAPI, string, error) {
	return &intent{h, user}, "local", nil
}

func (h *hub) SendBridgeStatus(_ context.Context, state *status.BridgeState) error {
	switch state.StateEvent {
	case status.StateStarting, status.StateUnconfigured, status.StateRunning:
		return nil // trạng thái của cả chương trình, không phải của nick
	}
	h.stateLock.Lock()
	h.state = *state
	h.stateLock.Unlock()
	h.emitState()
	return nil
}

func (h *hub) SendMessageStatus(_ context.Context, ms *bridgev2.MessageStatus, info *bridgev2.MessageStatusEventInfo) {
	if ms == nil || info == nil {
		return
	}
	result, reason := "", ""
	switch ms.Status {
	case event.MessageStatusSuccess:
		result = "sent"
		if len(ms.DeliveredTo) > 0 {
			result = "delivered"
		}
	case event.MessageStatusPending:
		return
	default:
		result, reason = "failed", ms.Message
		if reason == "" && ms.InternalError != nil {
			reason = ms.InternalError.Error()
		}
	}
	if r := h.takeRecall(info.SourceEventID); r != nil {
		if result == "failed" {
			r.done <- cmp.Or(reason, "không rõ lý do")
			return
		}
		_ = h.db.redact(r.target)
		h.changed(info.RoomID)
		r.done <- ""
		return
	}
	_ = h.db.exec(`UPDATE messages SET status=?, error=? WHERE id=? AND mine=1`, result, reason, string(info.SourceEventID))
	if result == "failed" && info.EventType != event.EventMessage && info.EventType != event.EventSticker {
		_ = h.db.exec(`DELETE FROM reactions WHERE id=?`, string(info.SourceEventID))
		h.emit(map[string]any{"event": "error", "chat": string(info.RoomID), "message": reason})
	}
	h.changed(info.RoomID)
}

func (h *hub) GenerateContentURI(_ context.Context, media networkid.MediaID) (id.ContentURIString, error) {
	return id.ContentURIString(directURI + base64.RawURLEncoding.EncodeToString(media)), nil
}

func (h *hub) ParseContentURI(_ context.Context, uri id.ContentURIString) (networkid.MediaID, error) {
	raw, ok := strings.CutPrefix(string(uri), directURI)
	if !ok {
		return nil, bridgev2.ErrDirectMediaNotEnabled
	}
	return base64.RawURLEncoding.DecodeString(raw)
}

func (h *hub) GetPowerLevels(context.Context, id.RoomID) (*event.PowerLevelsEventContent, error) {
	return &event.PowerLevelsEventContent{Users: map[id.UserID]int{botID: 9001}}, nil
}

func (h *hub) GetMembers(_ context.Context, room id.RoomID) (map[id.UserID]*event.MemberEventContent, error) {
	rows, err := h.db.db.Query(`SELECT user FROM members WHERE room=?`, string(room))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[id.UserID]*event.MemberEventContent{}
	for rows.Next() {
		var user string
		if err = rows.Scan(&user); err != nil {
			return nil, err
		}
		out[id.UserID(user)] = &event.MemberEventContent{Membership: event.MembershipJoin}
	}
	return out, rows.Err()
}

func (h *hub) GetMemberInfo(ctx context.Context, room id.RoomID, user id.UserID) (*event.MemberEventContent, error) {
	members, err := h.GetMembers(ctx, room)
	if err != nil {
		return nil, err
	}
	if m := members[user]; m != nil {
		return m, nil
	}
	return &event.MemberEventContent{Membership: event.MembershipLeave}, nil
}

func (h *hub) BatchSend(_ context.Context, room id.RoomID, req *mautrix.ReqBeeperBatchSend, _ []*bridgev2.MatrixSendExtra) (*mautrix.RespBeeperBatchSend, error) {
	resp := &mautrix.RespBeeperBatchSend{}
	var newest int64
	for _, evt := range req.Events {
		if err := h.save(room, evt.ID, evt.Sender, evt.Type, &evt.Content, evt.Timestamp); err != nil {
			return nil, err
		}
		newest = max(newest, evt.Timestamp)
		resp.EventIDs = append(resp.EventIDs, evt.ID)
	}
	// Lịch sử cũ kéo về không tính là tin chưa đọc
	if req.MarkReadBy != "" || !req.Forward && !req.ForwardIfNoMessages {
		_ = h.db.exec(`UPDATE rooms SET read_ts=MAX(read_ts,?) WHERE id=?`, newest, string(room))
	}
	h.changed(room)
	return resp, nil
}

func (h *hub) GenerateDeterministicRoomID(key networkid.PortalKey) id.RoomID {
	return id.RoomID(fmt.Sprintf("!%s.%s:%s", key.ID, key.Receiver, domain))
}

func (h *hub) GenerateDeterministicEventID(room id.RoomID, _ networkid.PortalKey, msg networkid.MessageID, part networkid.PartID) id.EventID {
	sum := sha256.Sum256([]byte(string(room) + "\x00" + string(msg) + "\x00" + string(part)))
	return id.EventID("$" + base64.RawURLEncoding.EncodeToString(sum[:]) + ":" + domain)
}

func (h *hub) GenerateReactionEventID(id.RoomID, *database.Message, networkid.UserID, networkid.EmojiID) id.EventID {
	return newEventID()
}

func (h *hub) changed(room id.RoomID) {
	h.emit(map[string]any{"event": "change", "chat": string(room)})
}

func kindOf(t event.Type, c *event.MessageEventContent) string {
	if t == event.EventSticker {
		return "sticker"
	}
	switch c.MsgType {
	case event.MsgImage:
		return "image"
	case event.MsgVideo:
		return "video"
	case event.MsgAudio:
		return "audio"
	case event.MsgFile:
		return "file"
	case event.MsgNotice:
		return "notice"
	}
	return "text"
}

func toMessage(room id.RoomID, evtID id.EventID, sender id.UserID, t event.Type, c *event.MessageEventContent, ts int64) *message {
	replyTo := string(c.RelatesTo.GetReplyTo())
	// WhatsApp gói tin chuyển tiếp trong một lớp nữa
	forwarded := c.MSC4553Forwarded != nil
	if inner := c.MSC4553Forwarded.GetContent(); inner != nil {
		c = inner
	}
	m := &message{ID: string(evtID), Room: string(room), TS: ts, Sender: string(sender), Mine: isMe(string(sender)), Kind: kindOf(t, c), Body: c.Body, ReplyTo: replyTo, Forwarded: forwarded}
	m.Media = string(c.URL)
	if c.File != nil && m.Media == "" {
		m.Media = string(c.File.URL)
	}
	if m.Media != "" {
		m.FileName = c.GetFileName()
		m.Body = c.GetCaption()
	} else if m.Kind != "notice" {
		m.Kind = "text"
	}
	if c.Info != nil {
		m.Mime, m.Size, m.Width, m.Height = c.Info.MimeType, c.Info.Size, c.Info.Width, c.Info.Height
		m.extra = extraOf(m.Kind, c.Info)
	}
	if current.linked {
		m.Body = whatsappText(c, m.Body)
	}
	return m
}

func (h *hub) save(room id.RoomID, evtID id.EventID, sender id.UserID, t event.Type, content *event.Content, ts int64) error {
	if current.linked && isChannel(room) {
		return nil
	}
	switch t {
	case event.EventReaction:
		c, ok := content.Parsed.(*event.ReactionEventContent)
		if !ok {
			return nil
		}
		return h.db.exec(`INSERT OR REPLACE INTO reactions (id,room,target,sender,emoji) VALUES (?,?,?,?,?)`,
			string(evtID), string(room), string(c.RelatesTo.EventID), string(sender), c.RelatesTo.Key)
	case event.EventRedaction:
		c, ok := content.Parsed.(*event.RedactionEventContent)
		if !ok {
			return nil
		}
		return h.db.redact(string(c.Redacts))
	case event.EventMessage, event.EventSticker:
		c, ok := content.Parsed.(*event.MessageEventContent)
		if !ok {
			return nil
		}
		if target := c.RelatesTo.GetReplaceID(); target != "" {
			next := c
			if c.NewContent != nil {
				next = c.NewContent
			}
			body := next.Body
			if current.linked {
				m := toMessage(room, id.EventID(target), sender, t, next, ts)
				if done, err := h.db.fillNotice(m); done || err != nil {
					return err
				}
				body = m.Body
			}
			return h.db.exec(`UPDATE messages SET body=?, edited=1 WHERE id=? AND deleted=0`, body, string(target))
		}
		m := toMessage(room, evtID, sender, t, c, ts)
		if mark, _ := content.Raw[forwardedKey].(bool); mark {
			m.Forwarded = true
		}
		if call := callOf(c, content.Raw); call != nil {
			m.setCall(call)
			if !call.Ring {
				if done, err := h.db.endCall(m); done || err != nil {
					return err
				}
			}
			if isCallEnd(c) || h.db.hasOwnCall(m) {
				return nil // không rõ là cuộc nào, hoặc gọi bằng SUPER SONAI nên đã ghi rồi
			}
		}
		return h.db.putMessage(m)
	default:
		// Bình chọn và các loại tin lạ: vẫn hiện phần chữ nếu có
		if c, ok := content.Parsed.(*event.MessageEventContent); ok && c.Body != "" {
			return h.db.putMessage(toMessage(room, evtID, sender, t, c, ts))
		}
		return nil
	}
}

// intent là "một người" trong hộp thư: bạn bè, chính mình, hoặc hệ thống.
type intent struct {
	*hub
	user id.UserID
}

func (i *intent) GetMXID() id.UserID   { return i.user }
func (i *intent) IsDoublePuppet() bool { return i.user == meID }

func (i *intent) SendMessage(_ context.Context, room id.RoomID, t event.Type, content *event.Content, extra *bridgev2.MatrixSendExtra) (*mautrix.RespSendEvent, error) {
	evtID, ts := newEventID(), time.Now()
	if extra != nil && !extra.Timestamp.IsZero() {
		ts = extra.Timestamp
	}
	c, ok := content.Parsed.(*event.MessageEventContent)
	// Tin lúc đầu chưa giải mã được, giờ mới đọc được: với chủ nick đây mới là lúc khách nhắn tới
	var late id.EventID
	if ok && current.linked {
		if target := c.RelatesTo.GetReplaceID(); target != "" && i.isNotice(target) {
			late = target
		}
	}
	if err := i.save(room, evtID, i.user, t, content, ts.UnixMilli()); err != nil {
		return nil, err
	}
	if late != "" && !isMe(string(i.user)) {
		i.notify(room, late)
	}
	if ok && c.RelatesTo.GetReplaceID() == "" {
		if isMe(string(i.user)) {
			// Đã trả lời từ máy khác thì các tin trước đó coi như đã đọc
			_ = i.db.exec(`UPDATE rooms SET read_ts=MAX(read_ts,?) WHERE id=?`, ts.UnixMilli(), string(room))
		} else if time.Since(ts) < 10*time.Minute {
			i.notify(room, evtID)
		}
	}
	i.changed(room)
	return &mautrix.RespSendEvent{EventID: evtID}, nil
}

func (h *hub) isNotice(evtID id.EventID) bool {
	m, err := h.db.message(string(evtID))
	return err == nil && m.Kind == "notice"
}

func (h *hub) notify(room id.RoomID, evtID id.EventID) {
	m, err := h.db.message(string(evtID))
	if err != nil || m.Kind == "notice" || m.Call != nil && m.Call.Ring && h.ringing != nil && h.ringing(string(room)) {
		return
	}
	var name string
	var dm bool
	var mutedUntil int64
	if h.db.db.QueryRow(`SELECT name, dm, muted_until FROM rooms WHERE id=?`, string(room)).Scan(&name, &dm, &mutedUntil) != nil || mutedUntil > time.Now().UnixMilli() {
		return
	}
	h.emit(map[string]any{"event": "message", "chat": string(room), "chatName": name, "dm": dm, "message": m})
}

func (i *intent) setState(room id.RoomID, t event.Type, key string, content *event.Content) error {
	switch c := content.Parsed.(type) {
	case *event.RoomNameEventContent:
		return i.db.exec(`UPDATE rooms SET name=? WHERE id=?`, c.Name, string(room))
	case *event.RoomAvatarEventContent:
		return i.db.exec(`UPDATE rooms SET avatar=? WHERE id=?`, string(c.URL), string(room))
	case *event.MemberEventContent:
		if key == "" || id.UserID(key) == botID {
			return nil
		}
		if c.Membership == event.MembershipJoin || c.Membership == event.MembershipInvite {
			return i.db.exec(`INSERT OR IGNORE INTO members (room,user) VALUES (?,?)`, string(room), key)
		}
		return i.db.exec(`DELETE FROM members WHERE room=? AND user=?`, string(room), key)
	}
	return nil
}

func (i *intent) SendState(_ context.Context, room id.RoomID, t event.Type, key string, content *event.Content, _ time.Time) (*mautrix.RespSendEvent, error) {
	if err := i.setState(room, t, key, content); err != nil {
		return nil, err
	}
	i.changed(room)
	return &mautrix.RespSendEvent{EventID: newEventID()}, nil
}

func (i *intent) MarkRead(_ context.Context, room id.RoomID, evtID id.EventID, ts time.Time) error {
	at := ts.UnixMilli()
	if m, err := i.db.message(string(evtID)); err == nil {
		at = m.TS
	}
	column := "other_read_ts"
	if isMe(string(i.user)) {
		column = "read_ts"
	}
	err := i.db.exec(`UPDATE rooms SET `+column+`=MAX(`+column+`,?) WHERE id=?`, at, string(room))
	if err == nil && column == "other_read_ts" {
		err = i.db.markSeen(string(room), string(i.user), at)
	}
	i.changed(room)
	return err
}

func (i *intent) MarkUnread(context.Context, id.RoomID, bool) error { return nil }
func (i *intent) MarkTyping(_ context.Context, room id.RoomID, _ bridgev2.TypingType, timeout time.Duration) error {
	if !isMe(string(i.user)) {
		// Kèm tên và ảnh để nhóm biết ai đang gõ
		name, avatar := i.db.profile(string(i.user))
		i.emit(map[string]any{"event": "typing", "chat": string(room), "ms": timeout.Milliseconds(),
			"user": string(i.user), "name": name, "avatar": avatar})
	}
	return nil
}

func (i *intent) DownloadMedia(ctx context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo) ([]byte, error) {
	path, _, _, err := i.media(ctx, string(uri))
	if err != nil {
		return nil, err
	}
	return os.ReadFile(path)
}

func (i *intent) DownloadMediaToFile(ctx context.Context, uri id.ContentURIString, _ *event.EncryptedFileInfo, _ bool, cb func(*os.File) error) error {
	path, _, _, err := i.media(ctx, string(uri))
	if err != nil {
		return err
	}
	src, err := os.Open(path)
	if err != nil {
		return err
	}
	defer src.Close()
	// Đưa bản sao, vì hàm nhận có thể sửa file
	tmp, err := os.CreateTemp(i.mediaDir, "tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	if _, err = io.Copy(tmp, src); err != nil {
		return err
	}
	if _, err = tmp.Seek(0, io.SeekStart); err != nil {
		return err
	}
	return cb(tmp)
}

func (h *hub) addFile(data io.Reader, name, mimeType string) (string, error) {
	uri := localURI + randomID()
	path := h.mediaPath(uri)
	if err := writeLimited(path, data); err != nil {
		return "", err
	}
	return uri, h.db.exec(`INSERT INTO files (uri,path,mime,name) VALUES (?,?,?,?)`, uri, path, mimeType, name)
}

func (i *intent) UploadMedia(_ context.Context, _ id.RoomID, data []byte, name, mimeType string) (id.ContentURIString, *event.EncryptedFileInfo, error) {
	uri, err := i.addFile(strings.NewReader(string(data)), name, mimeType)
	return id.ContentURIString(uri), nil, err
}

func (i *intent) UploadMediaStream(_ context.Context, _ id.RoomID, _ int64, _ bool, cb bridgev2.FileStreamCallback) (id.ContentURIString, *event.EncryptedFileInfo, error) {
	tmp, err := os.CreateTemp(i.mediaDir, "tmp-*")
	if err != nil {
		return "", nil, err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	res, err := cb(tmp)
	if err != nil {
		return "", nil, bridgev2.CallbackError{Type: "write", Wrapped: err}
	}
	var src io.Reader = tmp
	if res.ReplacementFile != "" {
		defer os.Remove(res.ReplacementFile)
		f, err := os.Open(res.ReplacementFile)
		if err != nil {
			return "", nil, err
		}
		defer f.Close()
		src = f
	} else if _, err = tmp.Seek(0, io.SeekStart); err != nil {
		return "", nil, err
	}
	uri, err := i.addFile(src, res.FileName, res.MimeType)
	return id.ContentURIString(uri), nil, err
}

func (i *intent) SetDisplayName(_ context.Context, name string) error {
	return i.db.exec(`INSERT INTO profiles (user,name) VALUES (?,?) ON CONFLICT (user) DO UPDATE SET name=excluded.name`, string(i.user), name)
}

func (i *intent) SetAvatarURL(_ context.Context, url id.ContentURIString) error {
	return i.db.exec(`INSERT INTO profiles (user,avatar) VALUES (?,?) ON CONFLICT (user) DO UPDATE SET avatar=excluded.avatar`, string(i.user), string(url))
}
func (i *intent) SetExtraProfileMeta(context.Context, any) error { return nil }
func (i *intent) SetProfile(context.Context, any) error          { return nil }

func (i *intent) CreateRoom(_ context.Context, req *mautrix.ReqCreateRoom) (id.RoomID, error) {
	room := req.BeeperLocalRoomID
	if room == "" {
		room = id.RoomID("!" + randomID() + ":" + domain)
	}
	space := req.CreationContent["type"] == event.RoomTypeSpace
	err := i.db.exec(`INSERT INTO rooms (id,name,dm,space) VALUES (?,?,?,?) ON CONFLICT (id) DO UPDATE SET name=excluded.name, dm=excluded.dm`,
		string(room), req.Name, req.IsDirect, space)
	if err != nil {
		return "", err
	}
	for _, evt := range req.InitialState {
		if err = i.setState(room, evt.Type, evt.GetStateKey(), &evt.Content); err != nil {
			return "", err
		}
	}
	for _, user := range req.BeeperInitialMembers {
		if user != botID {
			if err = i.db.exec(`INSERT OR IGNORE INTO members (room,user) VALUES (?,?)`, string(room), string(user)); err != nil {
				return "", err
			}
		}
	}
	i.changed(room)
	return room, nil
}

func (i *intent) DeleteRoom(_ context.Context, room id.RoomID, puppetsOnly bool) error {
	if puppetsOnly {
		return nil
	}
	for _, q := range []string{`DELETE FROM messages WHERE room=?`, `DELETE FROM reactions WHERE room=?`, `DELETE FROM members WHERE room=?`, `DELETE FROM seen WHERE room=?`, `DELETE FROM rooms WHERE id=?`} {
		if err := i.db.exec(q, string(room)); err != nil {
			return err
		}
	}
	i.changed(room)
	return nil
}

func (i *intent) EnsureJoined(_ context.Context, room id.RoomID, _ ...bridgev2.EnsureJoinedParams) error {
	if i.user == botID {
		return nil
	}
	return i.db.exec(`INSERT OR IGNORE INTO members (room,user) VALUES (?,?)`, string(room), string(i.user))
}
func (i *intent) EnsureInvited(_ context.Context, room id.RoomID, user id.UserID) error {
	return (&intent{i.hub, user}).EnsureJoined(context.Background(), room)
}
func (i *intent) TagRoom(context.Context, id.RoomID, event.RoomTag, bool) error { return nil }
func (i *intent) MuteRoom(_ context.Context, room id.RoomID, until time.Time) error {
	at := int64(0)
	if !until.IsZero() {
		at = until.UnixMilli()
	}
	return i.db.exec(`UPDATE rooms SET muted_until=? WHERE id=?`, at, string(room))
}
func (i *intent) GetEvent(_ context.Context, room id.RoomID, evtID id.EventID) (*event.Event, error) {
	if current.linked { // các nền tảng khác tự có nội dung trích dẫn, trả về ở đây lại thành thừa
		return i.quoted(room, evtID)
	}
	return nil, mautrix.MNotFound
}

func (h *hub) mediaPath(uri string) string {
	sum := sha256.Sum256([]byte(uri))
	return filepath.Join(h.mediaDir, hex.EncodeToString(sum[:16]))
}

var errTooLarge = errors.New("tệp quá lớn (tối đa 25MB)")

func writeLimited(path string, r io.Reader) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), "tmp-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	n, err := io.Copy(tmp, io.LimitReader(r, maxFileSize+1))
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	} else if n > maxFileSize {
		return errTooLarge
	}
	return os.Rename(tmp.Name(), path)
}

// media trả về file trên máy. Ảnh trong tin nhắn chỉ tải từ Facebook khi có người mở xem.
func (h *hub) media(ctx context.Context, uri string) (path, mimeType, name string, err error) {
	if path, mimeType, name, ok := h.db.file(uri); ok {
		if _, err = os.Stat(path); err == nil {
			now := time.Now()
			_ = os.Chtimes(path, now, now)
			return path, mimeType, name, nil
		}
	}
	mediaID, err := h.ParseContentURI(ctx, id.ContentURIString(uri))
	if err != nil {
		return "", "", "", errors.New("tệp không còn trên máy")
	}
	res, err := h.br.Network.(bridgev2.DirectMediableNetwork).Download(ctx, mediaID, map[string]string{})
	if err != nil {
		return "", "", "", err
	}
	path = h.mediaPath(uri)
	switch r := res.(type) {
	case *mediaproxy.GetMediaResponseURL:
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, r.URL, nil)
		if err != nil {
			return "", "", "", err
		}
		resp, err := h.http.Do(req)
		if err != nil {
			return "", "", "", err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return "", "", "", fmt.Errorf("%s trả HTTP %d", current.name, resp.StatusCode)
		}
		mimeType = resp.Header.Get("Content-Type")
		err = writeLimited(path, resp.Body)
		if err != nil {
			return "", "", "", err
		}
	case *mediaproxy.GetMediaResponseFile:
		tmp, err := os.CreateTemp(h.mediaDir, "tmp-*")
		if err != nil {
			return "", "", "", err
		}
		defer os.Remove(tmp.Name())
		meta, err := r.Callback(tmp)
		_ = tmp.Close()
		if err != nil {
			return "", "", "", err
		}
		from := tmp.Name()
		if meta != nil {
			mimeType = meta.ContentType
			if meta.ReplacementFile != "" {
				from = meta.ReplacementFile
			}
		}
		if err = os.Rename(from, path); err != nil {
			return "", "", "", err
		}
	case mediaproxy.GetMediaResponseWriter:
		mimeType = r.GetContentType()
		pr, pw := io.Pipe()
		go func() {
			_, err := r.WriteTo(pw)
			pw.CloseWithError(err)
		}()
		err = writeLimited(path, pr)
		_ = pr.CloseWithError(errTooLarge)
		if err != nil {
			return "", "", "", err
		}
	default:
		return "", "", "", fmt.Errorf("không đọc được tệp kiểu %T", res)
	}
	mimeType, _, _ = mime.ParseMediaType(mimeType)
	if mimeType == "" || mimeType == "application/octet-stream" {
		mimeType = sniff(path)
	}
	return path, mimeType, "", h.db.exec(`INSERT OR REPLACE INTO files (uri,path,mime,name) VALUES (?,?,?,'')`, uri, path, mimeType)
}

func sniff(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return "application/octet-stream"
	}
	defer f.Close()
	buf := make([]byte, 512)
	n, _ := io.ReadFull(f, buf)
	t, _, _ := mime.ParseMediaType(http.DetectContentType(buf[:n]))
	return t
}

func (h *hub) emitState() {
	h.refreshSelf()
	h.stateLock.Lock()
	s := h.state
	h.stateLock.Unlock()
	raw, _ := json.Marshal(s.Error)
	h.emit(map[string]any{"event": "state", "state": string(s.StateEvent), "error": json.RawMessage(raw), "message": s.Message, "history": h.hasHistory != nil && h.hasHistory(), "profile": h.profile()})
}

// Tên và ảnh của chính nick này, chưa biết thì là nil
func (h *hub) profile() any {
	if h.br == nil {
		return nil
	}
	for _, login := range h.br.GetAllCachedUserLogins() {
		if p := login.RemoteProfile; p.Name != "" || p.Username != "" || p.Phone != "" {
			uid := string(login.ID)
			if alt := selfAlt.Load(); alt != nil {
				uid = *alt
			}
			return map[string]string{"uid": uid, "name": p.Name, "username": cmp.Or(p.Username, p.Phone), "avatar": string(p.Avatar)}
		}
	}
	return nil
}
