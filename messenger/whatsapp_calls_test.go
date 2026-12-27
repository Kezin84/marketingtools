package main

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/purpshell/meowcaller"
	"github.com/rs/zerolog"
	"go.mau.fi/whatsmeow/types"
)

// Cuộc gọi giả: ghi lại lệnh nhận được, bài thử tự đóng vai bên kia.
type fakeCall struct {
	id    string
	peer  types.JID
	video bool
	opus  bool

	lock     sync.Mutex
	did      []string
	ended    bool
	source   meowcaller.AudioSource
	speaker  meowcaller.AudioSink
	screen   meowcaller.VideoSink
	onKey    func()
	onVideo  func(meowcaller.VideoState)
	onMute   func(bool)
	onState  func(meowcaller.CallPhase)
	onAccept func()
	onReady  func()
	onEnd    func(string)
}

func (f *fakeCall) note(what string) error {
	f.lock.Lock()
	defer f.lock.Unlock()
	f.did = append(f.did, what)
	return nil
}

func (f *fakeCall) end(reason string) {
	f.lock.Lock()
	first := !f.ended
	f.ended = true
	f.lock.Unlock()
	if first {
		f.onEnd(reason)
	}
}

func (f *fakeCall) log() string {
	f.lock.Lock()
	defer f.lock.Unlock()
	return strings.Join(f.did, " ")
}

func onOff(what string, on bool) string {
	if on {
		return what + "+"
	}
	return what + "-"
}

func (f *fakeCall) ID() string                  { return f.id }
func (f *fakeCall) Peer() types.JID             { return f.peer }
func (f *fakeCall) State() meowcaller.CallPhase { return meowcaller.CallPhaseIdle }
func (f *fakeCall) IsVideo() bool               { return f.video }
func (f *fakeCall) NeedsOpus() bool             { return f.opus }
func (f *fakeCall) Answer() error               { return f.note("answer") }
func (f *fakeCall) Reject() error               { f.end("rejected"); return f.note("reject") }
func (f *fakeCall) Hangup() error               { f.end("hangup"); return f.note("hangup") }
func (f *fakeCall) SetMuted(on bool) error      { return f.note(onOff("mute", on)) }
func (f *fakeCall) StartVideo() error           { return f.note("start-video") }
func (f *fakeCall) AcceptVideo() error          { return f.note("accept-video") }
func (f *fakeCall) StopVideo() error            { return f.note("stop-video") }
func (f *fakeCall) SetVideoEnabled(on bool) error {
	return f.note(onOff("camera", on))
}
func (f *fakeCall) SendVideoWithDuration(frame []byte, d time.Duration) error {
	return f.note("frame:" + d.String())
}
func (f *fakeCall) RequestPeerKeyframe() { _ = f.note("ask-key") }
func (f *fakeCall) Play(src meowcaller.AudioSource) *meowcaller.Player {
	f.source = src
	return nil
}
func (f *fakeCall) Receive(sink meowcaller.AudioSink)           { f.speaker = sink }
func (f *fakeCall) ReceiveVideo(sink meowcaller.VideoSink)      { f.screen = sink }
func (f *fakeCall) OnVideoKeyframeRequest(fn func())            { f.onKey = fn }
func (f *fakeCall) OnVideoState(fn func(meowcaller.VideoState)) { f.onVideo = fn }
func (f *fakeCall) OnMuteState(fn func(bool))                   { f.onMute = fn }
func (f *fakeCall) OnStateChange(fn func(meowcaller.CallPhase)) { f.onState = fn }
func (f *fakeCall) OnPeerAccept(fn func())                      { f.onAccept = fn }
func (f *fakeCall) OnReady(fn func())                           { f.onReady = fn }
func (f *fakeCall) OnEnd(fn func(string))                       { f.onEnd = fn }

func TestWhatsAppCalls(t *testing.T) {
	if err := pickService("whatsapp"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { current, self = messengerService, "" })
	dir := t.TempDir()
	db, err := openStore(filepath.Join(dir, "inbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := openSession(filepath.Join(dir, "session.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close(); db.db.Close() })
	network, err := newWhatsApp()
	if err != nil {
		t.Fatal(err)
	}

	var lock sync.Mutex
	var steps []map[string]any
	var packets []*mediaPacket
	a := &app{conn: network}
	a.phone = &phone{app: a}
	a.hub = &hub{db: db, mediaDir: dir, ringing: a.phone.rings, emit: func(v any) {
		lock.Lock()
		defer lock.Unlock()
		switch v := v.(type) {
		case *mediaPacket:
			packets = append(packets, v)
		case map[string]any:
			if v["event"] == "call" {
				steps = append(steps, v)
			}
		}
	}}
	newBridge(session, zerolog.Nop(), a.hub, network, "")

	const room, group = "!lan:x", "!nhom:x"
	lan := types.NewJID("222222222222222", types.HiddenUserServer)
	ghost := string(a.FormatGhostMXID("lid-" + "222222222222222"))
	for _, q := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO rooms (id, name, avatar, dm) VALUES (?, 'Lan', 'mxc://a/lan', 1)`, []any{room}},
		{`INSERT INTO rooms (id, name, dm) VALUES (?, 'Nhóm', 0)`, []any{group}},
		{`INSERT INTO members (room, user) VALUES (?, ?), (?, ?), (?, ?)`, []any{room, ghost, room, string(meID), group, ghost}},
	} {
		if err = db.exec(q.sql, q.args...); err != nil {
			t.Fatal(err)
		}
	}

	must := func(ok bool, what string, got ...any) {
		t.Helper()
		if !ok {
			t.Fatal("SAI:", what, got)
		}
		t.Log("đúng:", what)
	}
	wait := func(what string, ok func() bool) {
		t.Helper()
		for end := time.Now().Add(4 * time.Second); !ok(); time.Sleep(10 * time.Millisecond) {
			if time.Now().After(end) {
				t.Fatal("SAI:", what)
			}
		}
		t.Log("đúng:", what)
	}
	said := func(ref string) string {
		lock.Lock()
		defer lock.Unlock()
		var out []string
		for _, s := range steps {
			if s["call"] == ref {
				word := s["step"].(string)
				if end, ok := s["end"]; ok {
					word += ":" + end.(string)
				}
				if on, ok := s["on"].(bool); ok {
					word = onOff(word, on)
				}
				out = append(out, word)
			}
		}
		return strings.Join(out, " ")
	}
	rows := func() []*message { t.Helper(); return mustList(t, db, room) }
	lastCall := func() call { t.Helper(); list := rows(); return *list[len(list)-1].Call }
	page := func(ref string, kind int, ms uint32, data []byte) {
		raw, _ := json.Marshal(&mediaPacket{Call: ref, Kind: kind, MS: ms, Data: data})
		a.phone.fromPage(raw)
	}
	ringRow := func(id string, video bool) {
		m := &message{ID: id, Room: room, TS: time.Now().UnixMilli(), Sender: ghost}
		m.setCall(&call{Video: video, Ring: true})
		if err := db.putMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.Background()

	// ---- Gọi đi ----
	must(a.phone.start(ctx, "R0", room, false) != nil, "chưa nối thì chưa gọi được")
	var dialed *fakeCall
	var target string
	a.phone.dial = func(_ context.Context, to string, video bool) (liveCall, error) {
		target = to
		if dialed == nil {
			return nil, errors.New("không gọi được")
		}
		dialed.video = video
		return dialed, nil
	}
	must(a.phone.start(ctx, "R0", group, false) != nil, "nhóm thì không gọi")
	must(a.phone.start(ctx, "R0", room, false) != nil && !a.phone.busy(), "bấm số lỗi thì trả máy lại")

	dialed = &fakeCall{id: "W1", peer: lan}
	must(a.phone.start(ctx, "R1", room, false) == nil && target == lan.String(), "bấm số đúng người", target)
	must(a.phone.start(ctx, "R2", room, false) != nil, "mỗi lúc một cuộc gọi")
	dialed.onState(meowcaller.CallPhaseRinging)
	page("R1", mediaAudio, 0, make([]byte, 6400))
	frame, err := dialed.source.ReadFrame()
	must(len(frame) == 0 && err == nil, "bên kia chưa nghe thì chưa gửi tiếng")
	dialed.onAccept()
	dialed.onReady()
	dialed.onReady()
	loud := make([]byte, 6400)
	for i := 0; i < len(loud); i += 2 {
		loud[i], loud[i+1] = 0x00, 0x40
	}
	page("R1", mediaAudio, 0, loud)
	frame, err = dialed.source.ReadFrame()
	must(len(frame) == meowcaller.FrameSamples && frame[0] == 0.5 && err == nil, "tiếng của mình tới bên kia", len(frame), err)
	_ = dialed.speaker.WriteFrame([]float32{-2, -0.5, 0, 0.5, 2})
	must(len(packets) == 1 && slices.Equal(packets[0].Data, []byte{0, 0x80, 0, 0xC0, 0, 0, 0, 0x40, 0xFF, 0x7F}), "tiếng của bên kia tới trình duyệt", packets)
	dialed.onMute(true)
	must(a.phone.do("R1", "mute", true) == nil && a.phone.do("R1", "camera", true) == nil, "tắt mic, bật camera")
	page("R1", mediaKey, 100, []byte{0, 0, 0, 1, 0x65})
	page("R1", mediaDelta, 166, []byte{0, 0, 0, 1, 0x41})
	page("R1", mediaAskKey, 0, nil)
	dialed.onVideo(meowcaller.VideoState{Raw: signalVideoReject})
	must(dialed.log() == "mute+ start-video frame:100ms frame:66ms ask-key", "lệnh tới cuộc gọi", dialed.log())
	page("R1", mediaDelta, 232, []byte{0, 0, 0, 1, 0x41})
	must(!strings.HasSuffix(dialed.log(), "66ms"), "bên kia không nhận video thì thôi gửi hình", dialed.log())
	must(a.phone.do("R1", "camera", true) == nil, "bật camera lần nữa")
	dialed.onVideo(meowcaller.VideoState{Raw: signalVideoAccept})
	must(a.phone.do("R1", "camera", false) == nil && strings.HasSuffix(dialed.log(), "start-video camera-"), "đã gọi video thì chỉ tắt hình", dialed.log())
	must(a.phone.do("R1", "hangup", false) == nil && !a.phone.busy(), "tắt máy")
	must(said("R1") == "ringing accepted ready muted+ refused video ended:hangup", "báo cho worker đúng thứ tự", said("R1"))
	must(a.phone.do("R1", "hangup", false) == nil && a.phone.do("R1", "mute", true) != nil, "tắt máy hai lần không lỗi")
	wait("ghi cuộc gọi đi", func() bool { return len(rows()) == 1 })
	must(lastCall() == call{Video: true, Result: callAnswered, Seconds: 1, Own: true} && rows()[0].Mine, "kết quả cuộc gọi đi", lastCall())
	log := &message{Room: room, Mine: true, TS: time.Now().UnixMilli(), Call: &call{Result: callAnswered, Seconds: 1}}
	must(db.hasOwnCall(log), "nhật ký gửi về sau không ghi thêm dòng")
	log.TS += callOwnSlack + 5000
	must(!db.hasOwnCall(log), "cuộc gọi khác thì vẫn ghi")

	for _, c := range []struct{ reason, end, result string }{
		{"rejected", "declined", callDeclined}, {"timeout", "missed", callMissed}, {"busy", "busy", callMissed},
		{"server:480", "failed", callMissed}, {"media_lost", "failed", callMissed},
	} {
		count := len(rows())
		dialed = &fakeCall{id: "W", peer: lan}
		ref := "O-" + c.reason
		must(a.phone.start(ctx, ref, room, false) == nil, "gọi lại")
		dialed.end(c.reason)
		must(said(ref) == "ended:"+c.end, "gọi đi, "+c.reason, said(ref))
		wait("ghi dòng "+c.end, func() bool { return len(rows()) == count+1 })
		must(lastCall().Result == c.result, "kết quả "+c.result, lastCall())
	}

	dialed = &fakeCall{id: "W2", peer: lan, opus: true}
	must(a.phone.start(ctx, "R3", room, false) == nil, "gọi máy đời cũ")
	dialed.onAccept()
	wait("tắt máy khi khác kiểu tiếng", func() bool { return !a.phone.busy() })
	must(said("R3") == "accepted ended:failed", "chỉ báo hết một lần", said("R3"))

	// Tắt máy lúc còn đang bấm số
	slow, free := &fakeCall{id: "W3", peer: lan}, make(chan struct{})
	a.phone.dial = func(context.Context, string, bool) (liveCall, error) { <-free; return slow, nil }
	started := make(chan error)
	go func() { started <- a.phone.start(ctx, "R4", room, false) }()
	wait("đang bấm số", a.phone.busy)
	must(a.phone.do("R4", "hangup", false) == nil, "tắt lúc đang bấm số")
	close(free)
	must(<-started == nil && slow.log() == "hangup" && !a.phone.busy(), "bấm xong thì tắt ngay", slow.log())

	// ---- Gọi đến ----
	time.Sleep(50 * time.Millisecond)
	count := len(rows())
	in := &fakeCall{id: "I1", peer: lan, video: true}
	a.phone.ring(in)
	ringRow("ring1", true)
	wait("báo có người gọi", func() bool { return said("I1") == "incoming" })
	info := steps[len(steps)-1]
	must(info["chat"] == room && info["name"] == "Lan" && info["avatar"] == "mxc://a/lan" && info["video"] == true, "biết ai gọi", info)
	must(a.phone.rings(room) && !a.phone.rings(group), "web đang đổ chuông cho đúng phòng")
	a.phone.ring(&fakeCall{id: "I2", peer: lan})
	must(said("I2") == "", "đang bận thì không báo thêm")
	must(a.phone.do("I1", "answer", false) == nil && a.phone.do("I1", "answer", false) == nil && in.log() == "answer", "nghe máy một lần", in.log())
	in.onReady()
	_ = in.screen.(*pictureSink)
	in.screen.(*pictureSink).SetOrientation(1)
	_ = in.screen.WriteVideo([]byte{0, 0, 0, 1, 0x65, 1})
	_ = in.screen.WriteVideo([]byte{0, 0, 0, 1, 0x41, 1})
	in.onKey()
	pics := packets[len(packets)-3:]
	must(pics[0].Kind == mediaKey && pics[0].Turn == 1 && pics[1].Kind == mediaDelta && pics[2].Kind == mediaAskKey, "hình của khách", pics)
	// WhatsApp báo hết trước khi mình kịp ghi
	over := &message{Room: room, TS: time.Now().UnixMilli(), Call: &call{}}
	done, err := db.endCall(over)
	must(done && err == nil, "tin báo hết điền vào dòng đổ chuông")
	in.end("hangup")
	wait("vẫn ghi đúng là đã nghe", func() bool { return lastCall() == call{Video: true, Result: callAnswered, Seconds: 1, Own: true} })
	must(len(rows()) == count+1 && said("I1") == "incoming ready ended:hangup", "không thêm dòng", said("I1"))

	for _, c := range []struct{ do, reason, end, result string }{
		{"hangup", "", "hangup", callDeclined}, {"", "timeout", "missed", callMissed}, {"", "hangup", "missed", callMissed},
		{"", "accepted_elsewhere", "elsewhere", callAnswered}, {"", "rejected_elsewhere", "elsewhere", callDeclined}, {"miss", "", "missed", callMissed},
	} {
		id := "I-" + c.do + "/" + c.reason
		in = &fakeCall{id: id, peer: lan}
		a.phone.ring(in)
		ringRow(id, false)
		wait("đổ chuông", func() bool { return said(id) == "incoming" })
		if c.do != "" {
			must(a.phone.do(id, c.do, false) == nil, "bấm "+c.do)
		} else {
			in.end(c.reason)
		}
		must(said(id) == "incoming ended:"+c.end && !a.phone.busy(), "gọi đến, "+c.do+c.reason, said(id))
		wait("ghi "+c.result, func() bool { m := lastCall(); return m.Own && m.Result == c.result })
	}

	in = &fakeCall{id: "I9", peer: types.NewJID("999", types.HiddenUserServer)}
	a.phone.ring(in)
	time.Sleep(200 * time.Millisecond)
	must(said("I9") == "" && a.phone.busy(), "chưa có cuộc trò chuyện thì chờ")
	in.end("timeout")
	must(said("I9") == "" && !a.phone.busy(), "hết trước khi kịp báo thì thôi")

	dialed = &fakeCall{id: "W9", peer: lan}
	a.phone.dial = func(context.Context, string, bool) (liveCall, error) { return dialed, nil }
	must(a.phone.start(ctx, "R9", room, true) == nil, "gọi video")
	a.phone.close()
	must(dialed.log() == "hangup" && !a.phone.busy(), "worker tắt thì tắt máy")
}

func TestVoiceBuffer(t *testing.T) {
	v := &voiceBuffer{}
	chunk := make([]byte, 640) // 20 ms
	read := func() int {
		frame, err := v.ReadFrame()
		if err != nil {
			t.Fatal(err)
		}
		return len(frame)
	}
	v.push(chunk)
	if v.open(); read() != 0 || len(v.pcm) != 0 {
		t.Fatal("tiếng trước khi nghe máy phải bỏ")
	}
	// Mạng đều: 3 gói 20 ms cho mỗi lượt 60 ms
	good := 0
	for range 100 {
		for range 3 {
			v.push(chunk)
		}
		if read() == meowcaller.FrameSamples {
			good++
		}
	}
	if good < 98 {
		t.Fatal("mạng đều mà bị ngắt", good)
	}
	// Dồn một cục 800 ms rồi lại đều: phải dần hết trễ
	for range 40 {
		v.push(chunk)
	}
	for range 4 * voiceWindow {
		for range 3 {
			v.push(chunk)
		}
		read()
	}
	if len(v.pcm) > voiceMaxWait {
		t.Fatal("còn trễ", len(v.pcm)*1000/meowcaller.SampleRate, "ms")
	}
	for range 200 {
		v.push(chunk)
	}
	if len(v.pcm) > voiceLimit {
		t.Fatal("dồn quá nhiều", len(v.pcm))
	}
	v.shut()
	if _, err := v.ReadFrame(); err == nil {
		t.Fatal("tắt máy rồi mà còn tiếng")
	}
}
