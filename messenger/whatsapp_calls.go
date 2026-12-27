package main

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/purpshell/meowcaller"
	"github.com/purpshell/meowcaller/rtp"
	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2/networkid"

	waconnector "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
)

// Gọi thoại và video WhatsApp cho từng người. Thư viện meowcaller (giấy phép MIT) nói chuyện với WhatsApp,
// micro, loa và camera là của trình duyệt đang mở SUPER SONAI, đi qua worker rồi tới đây bằng stdin/stdout.

// Loại gói tiếng và hình, giống mediaLink.ts của worker
const (
	mediaAudio  = 1 // PCM 16 bit, 16 kHz, một kênh
	mediaKey    = 2 // hình H.264 đầy đủ
	mediaDelta  = 3 // hình chỉ có phần thay đổi
	mediaAskKey = 4 // xin gửi lại hình đầy đủ
)

const (
	// Người lạ gọi tới thì cuộc trò chuyện được tạo sau tin báo cuộc gọi một chút
	callRoomWait = 5 * time.Second
	callRoomStep = 100 * time.Millisecond
	// Dòng đổ chuông có thể được ghi sau khi cuộc gọi đã hết
	callRowTries = 6
	callRowGap   = 500 * time.Millisecond

	callNoOpus  = "Máy bên kia dùng kiểu tiếng mà SUPER SONAI chưa hỗ trợ, hãy gọi bằng ứng dụng WhatsApp"
	callNoMedia = "Mất đường tiếng với máy bên kia"
)

// Phần của meowcaller.Call được dùng ở đây, tách ra để thử mà không cần gọi thật
type liveCall interface {
	ID() string
	Peer() types.JID
	State() meowcaller.CallPhase
	IsVideo() bool
	NeedsOpus() bool
	Answer() error
	Reject() error
	Hangup() error
	SetMuted(muted bool) error
	StartVideo() error
	AcceptVideo() error
	StopVideo() error
	SetVideoEnabled(enabled bool) error
	SendVideoWithDuration(accessUnit []byte, duration time.Duration) error
	RequestPeerKeyframe()
	Play(src meowcaller.AudioSource) *meowcaller.Player
	Receive(sink meowcaller.AudioSink)
	ReceiveVideo(sink meowcaller.VideoSink)
	OnVideoKeyframeRequest(fn func())
	OnVideoState(fn func(meowcaller.VideoState))
	OnMuteState(fn func(muted bool))
	OnStateChange(fn func(meowcaller.CallPhase))
	OnPeerAccept(fn func())
	OnReady(fn func())
	OnEnd(fn func(reason string))
}

type dialFunc func(ctx context.Context, target string, video bool) (liveCall, error)

// Máy gọi của nick đang chạy. Mỗi lúc chỉ một cuộc gọi.
type phone struct {
	app    *app
	lock   sync.Mutex
	client *whatsmeow.Client
	dial   dialFunc
	now    *phoneCall
}

type phoneCall struct {
	phone *phone
	ref   string // mã worker dùng để gọi tên cuộc này
	out   bool
	since time.Time
	users []string // mã của người bên kia, có thể có hai

	lock   sync.Mutex
	live   liveCall // nil = đang bấm số
	chat   string
	video  bool // hai bên đang ở chế độ gọi video
	camera bool // mình đang gửi hình
	told   bool // worker đã biết cuộc gọi này
	taken  bool // mình đã bấm nghe
	gone   bool // người dùng tắt máy lúc còn đang bấm số
	talkAt time.Time
	ended  bool
	frame  uint32 // giờ của hình vừa gửi
	voice  *voiceBuffer
}

// Phải gọi trước khi nối tới WhatsApp
func (p *phone) attach(client *whatsmeow.Client) {
	log := p.app.br.Log.With().Str("component", "calls").Logger()
	caller := meowcaller.NewClient(client, meowcaller.WithLogger(log), meowcaller.WithOfferGate(func(o meowcaller.IncomingOffer) bool {
		return !o.Group && !p.busy()
	}))
	if err := caller.HookError(); err != nil {
		log.Err(err).Msg("Calls are not available")
		return
	}
	caller.OnIncomingCall(func(c *meowcaller.Call) { p.ring(c) })
	p.lock.Lock()
	defer p.lock.Unlock()
	p.client = client
	p.dial = func(ctx context.Context, target string, video bool) (liveCall, error) {
		c, err := caller.CallWithOptions(ctx, target, meowcaller.CallOptions{Video: video})
		if err != nil {
			return nil, err // không trả c, vì nil có kiểu vẫn khác nil
		}
		return c, nil
	}
}

func watchNewClients(p *phone) {
	waconnector.OnNewClient = func(c *waconnector.WhatsAppClient) { p.attach(c.Client) }
}

func (p *phone) current() *phoneCall {
	p.lock.Lock()
	defer p.lock.Unlock()
	return p.now
}

func (p *phone) busy() bool { return p.current() != nil }

func (p *phone) find(ref string) (*phoneCall, error) {
	if c := p.current(); c != nil && c.ref == ref {
		return c, nil
	}
	return nil, errors.New("cuộc gọi đã kết thúc")
}

// Giữ máy cho cuộc gọi này, false = đang bận
func (p *phone) take(c *phoneCall) bool {
	p.lock.Lock()
	defer p.lock.Unlock()
	if p.now != nil {
		return false
	}
	c.phone, c.since, c.voice, p.now = p, time.Now(), &voiceBuffer{}, c
	return true
}

func (p *phone) drop(c *phoneCall) {
	p.lock.Lock()
	defer p.lock.Unlock()
	if p.now == c {
		p.now = nil
	}
}

// Đường dây của cuộc gọi, nil = đang bấm số
func (c *phoneCall) line() liveCall {
	c.lock.Lock()
	defer c.lock.Unlock()
	return c.live
}

func (c *phoneCall) tell(step string, more map[string]any) {
	v := map[string]any{"event": "call", "call": c.ref, "step": step}
	for key, value := range more {
		v[key] = value
	}
	c.phone.app.emit(v)
}

// ---- Gọi đi ----

func (p *phone) start(ctx context.Context, ref, chat string, video bool) error {
	p.lock.Lock()
	dial := p.dial
	p.lock.Unlock()
	user := p.app.roomUser(chat)
	switch jid := waid.ParseUserID(networkid.UserID(user)); {
	case ref == "":
		return errors.New("thiếu mã cuộc gọi")
	case user == "" || jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer:
		return errors.New("chỉ gọi được cho từng người")
	case dial == nil:
		return errors.New("nick này chưa sẵn sàng để gọi, thử lại sau ít phút")
	default:
		c := &phoneCall{ref: ref, chat: chat, out: true, video: video, camera: video, told: true, users: []string{user}}
		if !p.take(c) {
			return errors.New("nick này đang có cuộc gọi khác")
		}
		live, err := dial(ctx, jid.String(), video)
		if err != nil {
			p.drop(c)
			return err
		}
		c.follow(live)
		c.lock.Lock()
		gone := c.gone
		c.lock.Unlock()
		if gone {
			return live.Hangup()
		}
		return nil
	}
}

// ---- Gọi đến ----

// Chạy ngay trong lúc thư viện đang xử lý tin báo, không được chờ lâu ở đây
func (p *phone) ring(live liveCall) {
	video := live.IsVideo()
	c := &phoneCall{ref: live.ID(), video: video, camera: video, users: p.app.userKeys(p.client, live.Peer())}
	if !p.take(c) {
		return
	}
	c.follow(live)
	go c.announce()
}

func (c *phoneCall) announce() {
	a := c.phone.app
	chat := ""
	for end := time.Now().Add(callRoomWait); chat == "" && time.Now().Before(end); time.Sleep(callRoomStep) {
		if chat = a.dmRoom(c.users); chat != "" {
			break
		}
	}
	if chat == "" {
		a.br.Log.Warn().Msg("No chat for incoming call")
		return
	}
	name, avatar := a.db.roomLook(chat)
	c.lock.Lock()
	defer c.lock.Unlock()
	c.chat = chat
	if c.ended {
		return
	}
	c.told = true
	c.tell("incoming", map[string]any{"chat": chat, "name": name, "avatar": avatar, "video": c.video})
}

// Khách đang gọi trong phòng này và web đang đổ chuông, khỏi báo thêm một tin nữa
func (p *phone) rings(room string) bool {
	c := p.current()
	if c == nil || c.out {
		return false
	}
	return slices.Contains(c.users, p.app.roomUser(room))
}

// ---- Trong cuộc gọi ----

func (c *phoneCall) follow(live liveCall) {
	c.lock.Lock()
	c.live = live
	c.lock.Unlock()
	live.OnEnd(c.finish)
	live.OnStateChange(func(phase meowcaller.CallPhase) {
		if phase == meowcaller.CallPhaseRinging && c.out {
			c.tell("ringing", nil)
		}
	})
	live.OnPeerAccept(func() {
		c.voice.open()
		c.tell("accepted", nil)
		if live.NeedsOpus() {
			c.refuse(live)
		}
	})
	live.OnReady(c.talk)
	live.OnMuteState(func(muted bool) { c.tell("muted", map[string]any{"on": muted}) })
	live.OnVideoState(c.onVideoState)
	live.OnVideoKeyframeRequest(func() { c.emitMedia(mediaAskKey, 0, 0, nil) })
	live.Receive(meowcaller.SinkFunc(func(frame []float32) { c.emitMedia(mediaAudio, 0, 0, toPCM16(frame)) }))
	live.ReceiveVideo(&pictureSink{call: c, since: time.Now()})
	live.Play(c.voice)
	// Có thể đã đổi trạng thái trước khi kịp nghe
	switch live.State() {
	case meowcaller.CallPhaseRinging:
		if c.out {
			c.tell("ringing", nil)
		}
	case meowcaller.CallPhaseEnded:
		c.finish("server:")
	}
}

// Tiếng đầu tiên của bên kia đã tới
func (c *phoneCall) talk() {
	c.lock.Lock()
	first := c.talkAt.IsZero() && !c.ended
	if first {
		c.talkAt = time.Now()
	}
	c.lock.Unlock()
	if first {
		c.voice.open()
		c.tell("ready", nil)
	}
}

func (c *phoneCall) refuse(live liveCall) {
	c.lock.Lock()
	c.told = false // báo ngay ở đây, lúc tắt máy khỏi báo nữa
	c.lock.Unlock()
	c.tell("ended", map[string]any{"end": "failed", "note": callNoOpus})
	go func() { _ = live.Hangup() }()
}

func (c *phoneCall) onVideoState(s meowcaller.VideoState) {
	c.lock.Lock()
	asked := c.camera && !c.video
	refused := asked && (s.Raw == signalVideoReject || s.Raw == signalVideoCancel)
	switched := !c.video && (s.Upgrade || asked && (s.Active || s.Raw == signalVideoAccept))
	if refused {
		c.camera = false
	}
	if switched {
		c.video = true
	}
	c.lock.Unlock()
	if s.Upgrade {
		// Nhận hình của họ, còn camera của mình vẫn tắt tới khi người dùng tự bật
		if err := c.line().AcceptVideo(); err != nil {
			c.warn(err, "accept video")
		}
	}
	if switched {
		c.tell("video", nil)
	}
	if refused {
		c.tell("refused", nil)
	}
}

// Trạng thái video trong cuộc gọi, theo gói signaling của meowcaller
const (
	signalVideoAccept = 4
	signalVideoReject = 5
	signalVideoCancel = 8
)

func (c *phoneCall) warn(err error, what string) {
	c.phone.app.br.Log.Warn().Err(err).Str("action", what).Msg("Call action failed")
}

func (c *phoneCall) setCamera(live liveCall, on bool) error {
	c.lock.Lock()
	if c.camera == on {
		c.lock.Unlock()
		return nil
	}
	c.camera = on
	video := c.video
	c.lock.Unlock()
	var err error
	switch {
	case video:
		err = live.SetVideoEnabled(on)
	case on:
		err = live.StartVideo() // xin chuyển sang gọi video, bên kia phải đồng ý
	default:
		err = live.StopVideo()
	}
	if err != nil {
		c.lock.Lock()
		c.camera = !on
		c.lock.Unlock()
	}
	return err
}

func (p *phone) do(ref, action string, on bool) error {
	c, err := p.find(ref)
	if err != nil {
		if action == "hangup" || action == "miss" {
			return nil
		}
		return err
	}
	c.lock.Lock()
	live, answered := c.live, c.taken || !c.talkAt.IsZero()
	if action == "answer" {
		c.taken = true
	}
	c.gone = c.gone || action == "hangup"
	c.lock.Unlock()
	if live == nil {
		return nil // đang bấm số, bấm xong thì tự tắt
	}
	switch action {
	case "answer":
		if c.out || answered {
			return nil
		}
		if live.NeedsOpus() {
			return errors.New(callNoOpus)
		}
		c.voice.open()
		return live.Answer()
	case "hangup":
		if !c.out && !answered {
			return live.Reject()
		}
		return live.Hangup()
	case "miss": // chuông reo quá lâu mà WhatsApp không báo hết, thôi không chờ nữa
		c.finish("timeout")
		return nil
	case "mute":
		return live.SetMuted(on)
	case "camera":
		return c.setCamera(live, on)
	}
	return errors.New("không có lệnh này")
}

// Đang chạy thì worker tắt: báo bên kia để họ khỏi chờ
func (p *phone) close() {
	c := p.current()
	if c == nil {
		return
	}
	live := c.line()
	if live == nil {
		return
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		_ = live.Hangup()
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
	}
}

// ---- Hết cuộc gọi ----

func (c *phoneCall) finish(reason string) {
	c.lock.Lock()
	if c.ended {
		c.lock.Unlock()
		return
	}
	c.ended = true
	told, talkAt, video, taken := c.told, c.talkAt, c.video, c.taken
	c.lock.Unlock()
	c.phone.drop(c)
	c.voice.shut()

	end, note, result := "hangup", "", call{Video: video, Own: true}
	code, byServer := strings.CutPrefix(reason, "server:")
	switch {
	case !talkAt.IsZero():
		result.Result, result.Seconds = callAnswered, max(1, int(time.Since(talkAt).Seconds()))
		if reason == "media_lost" {
			end, note = "failed", callNoMedia
		}
	case byServer:
		end, note, result.Result = "failed", "WhatsApp không nhận cuộc gọi này", callMissed
		if code != "" {
			note += " (mã " + code + ")"
		}
	case reason == "media_lost":
		end, note, result.Result = "failed", callNoMedia, callMissed
	case c.out:
		result.Result = callMissed
		switch reason {
		case "timeout":
			end = "missed"
		case "busy":
			end = "busy"
		case "hangup": // mình tự tắt
		default:
			end, result.Result = "declined", callDeclined
		}
	case reason == "accepted_elsewhere":
		end, result.Result = "elsewhere", callAnswered
	case reason == "rejected_elsewhere":
		end, result.Result = "elsewhere", callDeclined
	case reason == "rejected": // mình bấm từ chối
		result.Result = callDeclined
	case taken: // bấm nghe rồi mà chưa kịp có tiếng
		result.Result = callAnswered
	default:
		end, result.Result = "missed", callMissed
	}
	if told {
		c.tell("ended", map[string]any{"end": end, "note": note})
	}
	go c.record(&result)
}

// Ghi vào khung chat. Cuộc gọi đến đã có dòng đổ chuông, chỉ việc điền kết quả.
func (c *phoneCall) record(result *call) {
	a := c.phone.app
	c.lock.Lock()
	chat := c.chat
	c.lock.Unlock()
	if c.out {
		m := &message{ID: string(newEventID()), Room: chat, TS: c.since.UnixMilli(), Sender: string(meID), Mine: true}
		m.setCall(result)
		if err := a.db.putMessage(m); err != nil {
			c.warn(err, "save call")
			return
		}
		a.emit(map[string]any{"event": "change", "chat": chat})
		return
	}
	for range callRowTries {
		if chat == "" {
			chat = a.dmRoom(c.users)
		}
		if chat != "" {
			if done, err := a.db.endOwnCall(chat, c.since, result); done || err != nil {
				if err != nil {
					c.warn(err, "save call")
				}
				a.emit(map[string]any{"event": "change", "chat": chat})
				return
			}
		}
		time.Sleep(callRowGap)
	}
}

// ---- Tiếng và hình ----

type mediaPacket struct {
	Event string `json:"event,omitempty"`
	Call  string `json:"call"`
	Kind  int    `json:"kind"`
	MS    uint32 `json:"ms,omitempty"`
	Turn  int    `json:"turn,omitempty"` // số lần xoay 90 độ theo chiều kim đồng hồ để hình đứng thẳng
	Data  []byte `json:"data,omitempty"`
}

func (c *phoneCall) emitMedia(kind int, ms uint32, turn int, data []byte) {
	c.phone.app.emit(&mediaPacket{Event: "call-media", Call: c.ref, Kind: kind, MS: ms, Turn: turn, Data: data})
}

// Gói từ trình duyệt. Phải xử lý đúng thứ tự nên không chạy song song như các lệnh khác.
func (p *phone) fromPage(raw json.RawMessage) {
	var m mediaPacket
	if json.Unmarshal(raw, &m) != nil {
		return
	}
	c, err := p.find(m.Call)
	if err != nil {
		return
	}
	switch m.Kind {
	case mediaAudio:
		c.voice.push(m.Data)
	case mediaAskKey:
		if live := c.line(); live != nil {
			live.RequestPeerKeyframe()
		}
	case mediaKey, mediaDelta:
		c.lock.Lock()
		live, on := c.live, c.camera && !c.talkAt.IsZero()
		step := time.Duration(int32(m.MS-c.frame)) * time.Millisecond
		c.frame = m.MS
		c.lock.Unlock()
		if on && live != nil {
			if step <= 0 || step > time.Second {
				step = time.Second / 15
			}
			_ = live.SendVideoWithDuration(m.Data, step)
		}
	}
}

// Hình của bên kia
type pictureSink struct {
	call  *phoneCall
	since time.Time
	turn  int
}

func (s *pictureSink) SetOrientation(turn int) { s.turn = turn & 3 }
func (s *pictureSink) WriteVideo(frame []byte) error {
	kind := mediaDelta
	if rtp.AUHasIDR(frame) {
		kind = mediaKey
	}
	s.call.emitMedia(kind, uint32(time.Since(s.since).Milliseconds()), s.turn, frame)
	return nil
}
func (s *pictureSink) Close() error { return nil }

// ---- Người và phòng ----

// WhatsApp gọi một người bằng cả số điện thoại lẫn mã ẩn, cuộc trò chuyện có thể mang mã nào cũng được
func (a *app) userKeys(client *whatsmeow.Client, jid types.JID) []string {
	jid = jid.ToNonAD()
	keys := []string{string(waid.MakeUserID(jid))}
	if client == nil {
		return keys
	}
	var alt types.JID
	if jid.Server == types.HiddenUserServer {
		alt, _ = client.Store.LIDs.GetPNForLID(context.Background(), jid)
	} else {
		alt, _ = client.Store.LIDs.GetLIDForPN(context.Background(), jid)
	}
	if !alt.IsEmpty() {
		keys = append(keys, string(waid.MakeUserID(alt)))
	}
	return keys
}

// Cuộc trò chuyện riêng với một người, rỗng = chưa có
func (a *app) dmRoom(users []string) string {
	for _, user := range users {
		rooms, _ := a.db.strings(`SELECT r.id FROM rooms r JOIN members m ON m.room=r.id WHERE r.dm=1 AND r.space=0 AND m.user=? LIMIT 1`,
			string(a.FormatGhostMXID(networkid.UserID(user))))
		if len(rooms) > 0 {
			return rooms[0]
		}
	}
	return ""
}

func (s *store) roomLook(room string) (name, avatar string) {
	_ = s.db.QueryRow(`SELECT name, avatar FROM rooms WHERE id=?`, room).Scan(&name, &avatar)
	if name == "" || avatar == "" {
		other, picture := s.fallbackName(&chat{ID: room, DM: true, Avatar: avatar})
		if name == "" {
			name = other
		}
		avatar = picture
	}
	return
}
