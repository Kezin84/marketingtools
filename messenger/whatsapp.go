package main

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"go.mau.fi/whatsmeow/types"
	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/provisionutil"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	waconnector "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
)

// WhatsApp vào như một thiết bị đã liên kết: quét mã QR hoặc gõ mã 8 ký tự trên điện thoại, không dùng cookie.
var whatsappService = service{name: "WhatsApp", home: "https://web.whatsapp.com/robots.txt", linked: true, setup: newWhatsApp}

const (
	linkTimeout = 6 * time.Minute
	// Điện thoại gửi lịch sử về dần sau khi liên kết. Quá chừng này mà chưa có gì thì coi như số không có tin cũ.
	historyGrace = 15 * time.Minute
	searchLimit  = 30
)

func newWhatsApp() (bridgev2.NetworkConnector, error) {
	conn := &waconnector.WhatsAppConnector{}
	if err := yaml.Unmarshal([]byte(waconnector.ExampleConfig), &conn.Config); err != nil {
		return nil, err
	}
	c := &conn.Config
	c.OSName, c.BrowserName = "SUPER SONAI", "chrome"
	c.DisplaynameTemplate = `{{or .FullName .BusinessName .PushName .Phone .RedactedPhone "Người dùng WhatsApp"}}`
	c.EnableStatusBroadcast = false
	c.UseWhatsAppRetryStore = true // khách chưa giải mã được thì máy gửi lại được, kể cả sau khi worker chạy lại
	c.AnimatedSticker.Target = "disable"
	c.HistorySync.MaxInitialConversations = 200
	c.HistorySync.DispatchWait = 20 * time.Second
	c.HistorySync.MediaRequests.AutoRequestMedia = false // ảnh cũ chỉ xin lại từ điện thoại khi có người mở xem
	return conn, c.PostProcess()
}

// WhatsApp gọi một người bằng cả số điện thoại lẫn một mã ẩn (lid). Tin của chính mình có thể mang mã này.
var selfAlt atomic.Pointer[string]

func (h *hub) whatsapp() *waconnector.WhatsAppClient {
	if h.br == nil {
		return nil
	}
	for _, login := range h.br.GetAllCachedUserLogins() {
		if client, ok := login.Client.(*waconnector.WhatsAppClient); ok {
			return client
		}
	}
	return nil
}

// Người ẩn số chỉ hiện mã riêng, số thật nằm trong bảng đối chiếu WhatsApp gửi kèm. Không có thì trả về rỗng.
func phoneOf(ctx context.Context, client *waconnector.WhatsAppClient, user networkid.UserID) string {
	jid := waid.ParseUserID(user)
	if jid.Server == types.HiddenUserServer && client.Device != nil {
		jid, _ = client.Device.LIDs.GetPNForLID(ctx, jid)
	}
	if jid.Server != types.DefaultUserServer || jid.User == "" {
		return ""
	}
	return "+" + jid.User
}

func (h *hub) refreshSelf() {
	client := h.whatsapp()
	if client == nil {
		return
	}
	if lid := client.GetLID(); !lid.IsEmpty() {
		alt := string(waid.MakeUserID(lid))
		selfAlt.Store(&alt)
	}
}

func hasWhatsAppHistory(meta *waid.UserLoginMetadata) bool {
	return !meta.HistorySyncPortalsNeedCreating || time.Since(meta.LoggedInAt.Time) > historyGrace
}

// Lịch sử về xong thì báo worker, vì lúc đó kết nối không đổi nên không có tin trạng thái nào
func (a *app) watchHistory(ctx context.Context) {
	tick := time.NewTicker(10 * time.Second)
	defer tick.Stop()
	known := a.hasHistory()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if now := a.hasHistory(); now != known {
				known = now
				a.emitState()
			}
		}
	}
}

// ---- Liên kết ----

type linkJob struct {
	ref    string
	cancel context.CancelFunc
	reject atomic.Pointer[string] // mã lỗi khi quét bằng số không đúng
}

func (a *app) cancelLink() {
	a.linkLock.Lock()
	defer a.linkLock.Unlock()
	if a.linking != nil {
		a.linking.cancel()
		a.linking = nil
	}
}

func (a *app) emitLink(job *linkJob, v map[string]any) {
	a.linkLock.Lock()
	current := a.linking == job
	a.linkLock.Unlock()
	if current {
		v["event"], v["ref"] = "link", job.ref
		a.write(v)
	}
}

func linkStep(step *bridgev2.LoginStep) map[string]any {
	kind := "qr"
	if step.DisplayAndWaitParams.Type == bridgev2.LoginDisplayTypeCode {
		kind = "code"
	}
	return map[string]any{"step": kind, "data": step.DisplayAndWaitParams.Data}
}

// Xin mã liên kết. Có số điện thoại thì xin mã 8 ký tự, không thì xin mã QR.
// Mã mới, kết quả xong hay hỏng báo sau bằng sự kiện "link".
func (a *app) link(ctx context.Context, p *params) (any, error) {
	if !current.linked {
		return nil, errors.New("nền tảng này không đăng nhập bằng mã")
	}
	a.loginLock.Lock()
	defer a.loginLock.Unlock()
	a.cancelLink()
	user, err := a.br.GetUserByMXID(ctx, meID)
	if err != nil {
		return nil, err
	}
	flow := waconnector.LoginFlowIDQR
	if p.Phone != "" {
		flow = waconnector.LoginFlowIDPhone
	}
	login, err := a.conn.CreateLogin(ctx, user, flow)
	if err != nil {
		return nil, err
	}
	linkCtx, cancel := context.WithTimeout(a.br.Log.WithContext(context.Background()), linkTimeout)
	job := &linkJob{ref: p.Ref, cancel: cancel}
	step, err := login.Start(ctx)
	if err != nil {
		cancel()
		return nil, err
	}
	// Biết số nào vừa quét trước khi liên kết xong, không đúng thì từ chối luôn
	accept := func(number string) bool {
		reason := ""
		if p.Expect != "" && number != p.Expect {
			reason = "OTHER_NUMBER"
		} else if slices.Contains(p.Known, number) {
			reason = "KNOWN_NUMBER"
		}
		if reason != "" {
			job.reject.Store(&reason)
			return false
		}
		self = number
		return true
	}
	switch l := login.(type) {
	case *waconnector.WALogin:
		l.Client.PrePairCallback = func(jid types.JID, _, _ string) bool { return accept(jid.User) }
	case interface{ onPair(func(string) bool) }: // bản giả lập
		l.onPair(accept)
	}
	if p.Phone != "" {
		if step, err = login.(bridgev2.LoginProcessUserInput).SubmitUserInput(ctx, map[string]string{"phone_number": p.Phone}); err != nil {
			login.Cancel()
			cancel()
			return nil, err
		}
	}
	a.linkLock.Lock()
	a.linking = job
	a.linkLock.Unlock()
	go a.waitLink(linkCtx, login.(bridgev2.LoginProcessDisplayAndWait), job)
	return linkStep(step), nil
}

func (a *app) waitLink(ctx context.Context, login bridgev2.LoginProcessDisplayAndWait, job *linkJob) {
	defer job.cancel()
	fail := func(code, message string) {
		a.emitLink(job, map[string]any{"step": "failed", "code": code, "message": message})
	}
	for {
		step, err := login.Wait(ctx)
		if reason := job.reject.Load(); reason != nil {
			fail(*reason, "")
			return
		} else if err != nil {
			var coded bridgev2.RespError
			errors.As(err, &coded)
			if errors.Is(err, context.DeadlineExceeded) {
				coded.ErrCode = bridgev2.ErrLoginTimedOut.ErrCode
			}
			fail(coded.ErrCode, err.Error())
			return
		}
		switch step.Type {
		case bridgev2.LoginStepTypeDisplayAndWait:
			a.emitLink(job, linkStep(step))
		case bridgev2.LoginStepTypeComplete:
			self = string(step.CompleteParams.UserLoginID)
			a.refreshSelf()
			a.emitLink(job, map[string]any{"step": "done", "uid": self})
			a.emitState()
			return
		default: // khóa truy cập (passkey) phải xác nhận trên trang web.whatsapp.com
			login.Cancel()
			fail("PASSKEY", "")
			return
		}
	}
}

// Gỡ thiết bị này khỏi danh sách "Thiết bị đã liên kết" trên điện thoại
func (a *app) unlink(ctx context.Context) error {
	a.cancelLink()
	for _, login := range a.br.GetAllCachedUserLogins() {
		login.Logout(ctx)
	}
	return nil
}

// ---- Tìm người ----

func isPhone(s string) bool {
	digits := strings.TrimPrefix(s, "+")
	return len(digits) >= 8 && len(digits) <= 15 && strings.Trim(digits, "0123456789") == ""
}

func validUser(user string) bool {
	if current.linked {
		return isPhone(user) || strings.HasPrefix(user, waid.LIDPrefix) && strings.Trim(user[len(waid.LIDPrefix):], "0123456789") == ""
	}
	return user != "" && strings.Trim(user, "0123456789") == ""
}

func (a *app) searchWhatsApp(ctx context.Context, login *bridgev2.UserLogin, query string) ([]person, error) {
	var found []*provisionutil.RespResolveIdentifier
	if isPhone(query) {
		r, err := provisionutil.ResolveIdentifier(ctx, login, query, false)
		if err != nil {
			return nil, err
		} else if r != nil {
			found = append(found, r)
		}
	} else {
		res, err := provisionutil.SearchUsers(ctx, login, query)
		if err != nil {
			return nil, err
		}
		found = res.Results
	}
	list := []person{}
	for _, r := range found {
		p := person{ID: string(r.ID), Name: r.Name, Avatar: string(r.AvatarURL)}
		if isMe(string(a.FormatGhostMXID(r.ID))) {
			continue
		}
		for _, ident := range r.Identifiers {
			if phone, ok := strings.CutPrefix(ident, "tel:"); ok {
				p.Username = phone
			}
		}
		if p.Username == "" && isPhone(query) {
			p.Username = query
		}
		p.Name = cmp.Or(p.Name, p.Username)
		list = append(list, p)
	}
	slices.SortFunc(list, func(x, y person) int { return strings.Compare(x.Name, y.Name) })
	return list[:min(len(list), searchLimit)], nil
}

// ---- Tin nhắn ----

// Kênh tin tức không phải cuộc trò chuyện, có kênh đăng cả trăm tin một ngày
func isChannel(room id.RoomID) bool {
	return strings.Contains(string(room), "@"+types.NewsletterServer)
}

// Loại tệp WhatsApp mở thẳng được. Loại khác vẫn gửi được dưới dạng tệp đính kèm.
func whatsappKind(kind event.MessageType, mimeType string, hasText bool) event.MessageType {
	ok := true
	switch kind {
	case event.MsgImage:
		ok = slices.Contains([]string{"image/jpeg", "image/png", "image/webp"}, mimeType)
	case event.MsgVideo:
		ok = slices.Contains([]string{"video/mp4", "video/3gpp"}, mimeType)
	case event.MsgAudio: // tin tiếng không kèm chữ được
		ok = !hasText && slices.Contains([]string{"audio/aac", "audio/mp4", "audio/amr", "audio/mpeg", "audio/ogg"}, mimeType)
	}
	if ok {
		return kind
	}
	return event.MsgFile
}

var whatsappPhrases = []struct{ en, vi string }{
	{"Decrypting message from WhatsApp failed", "Đang chờ tin nhắn này. WhatsApp đang nhờ người gửi gửi lại."},
	{"This message is in a restricted chat", "Tin này chỉ xem được trên điện thoại."},
	{"This Meta AI message", "Tin của Meta AI, chỉ xem được trên điện thoại."},
	{"You received a view once message", "Khách gửi ảnh hoặc video xem một lần, chỉ mở được trên điện thoại."},
	{"You sent a view once message", "Bạn đã gửi ảnh hoặc video xem một lần từ máy khác."},
	{"You received a one-time passcode", "Mã xác nhận, chỉ xem được trên điện thoại."},
	{"Started sharing live location", "Đang chia sẻ vị trí trực tiếp, xem trên điện thoại."},
	{"Unknown message type", "Loại tin này chỉ xem được trên điện thoại."},
	{"Unsupported business message", "Loại tin này chỉ xem được trên điện thoại."},
	{"Pinned a message", "Đã ghim một tin nhắn"},
	{"Unpinned a message", "Đã bỏ ghim một tin nhắn"},
	{"Kept a message", "Đã giữ lại một tin nhắn"},
	{"Unkept a message", "Đã bỏ giữ một tin nhắn"},
	{"Mentioned this chat in a status", "Đã nhắc tới cuộc trò chuyện này trong Trạng thái"},
	{"Failed to bridge", "Không tải được tệp này, xem trên điện thoại."},
	{"Old ", "Tệp cũ không còn trên WhatsApp, xem trên điện thoại."},
	{"Failed to ", "Không đọc được tin này, xem trên điện thoại."},
}

var whatsappPlaces = strings.NewReplacer("Live location: ", "Vị trí trực tiếp: ", "Location: ", "Vị trí: ",
	"\n\nLive updates are only visible in the WhatsApp app.", "")

func whatsappText(c *event.MessageEventContent, body string) string {
	switch c.MsgType {
	case event.MsgNotice:
		for _, p := range whatsappPhrases {
			if strings.HasPrefix(body, p.en) {
				return p.vi
			}
		}
	case event.MsgLocation:
		return strings.TrimSpace(strings.ReplaceAll(whatsappPlaces.Replace(body), "\n\n", "\n"))
	}
	return body
}

// Nội dung tin được trích dẫn, để người nhận thấy đúng câu mình đang trả lời
func (h *hub) quoted(room id.RoomID, evtID id.EventID) (*event.Event, error) {
	m, err := h.db.message(string(evtID))
	if err != nil {
		return nil, err
	}
	body := m.Body
	if body == "" {
		body = cmp.Or(map[string]string{"image": "Ảnh", "video": "Video", "audio": "Tin thoại", "sticker": "Nhãn dán"}[m.Kind], m.FileName, "Tin nhắn")
	}
	return &event.Event{
		ID: evtID, RoomID: room, Sender: id.UserID(m.Sender), Type: event.EventMessage, Timestamp: m.TS,
		Content: event.Content{Parsed: &event.MessageEventContent{MsgType: event.MsgText, Body: body}},
	}, nil
}
