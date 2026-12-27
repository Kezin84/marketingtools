package main

import (
	"path/filepath"
	"testing"

	"maunium.net/go/mautrix/event"
)

func TestCallOf(t *testing.T) {
	defer func() { current = messengerService }()
	action := func(kind string) *event.BeeperActionMessage {
		return &event.BeeperActionMessage{Type: event.BeeperActionMessageCall, CallType: event.BeeperActionMessageCallType(kind)}
	}
	mark := func(v map[string]any) map[string]any { return map[string]any{callKey: v} }
	for _, c := range []struct {
		linked bool
		body   string
		action *event.BeeperActionMessage
		raw    map[string]any
		mine   bool
		want   call
		text   string
	}{
		{false, "Audio call (2:05)", action("voice"), mark(map[string]any{"missed": false}), false, call{Result: callAnswered, Seconds: 125}, "📞 Cuộc gọi thoại đến (2:05)"},
		{false, "Video call (1:00:07)", action("video"), nil, true, call{Video: true, Result: callAnswered, Seconds: 3607}, "📹 Cuộc gọi video đi (1:00:07)"},
		{false, "Cuộc gọi thoại", action("voice"), mark(map[string]any{"missed": true}), false, call{Result: callMissed}, "📞 Cuộc gọi thoại nhỡ"},
		{false, "Missed video call", action("video"), nil, true, call{Video: true, Result: callMissed}, "📹 Cuộc gọi video đi, không trả lời"},
		{false, "Cuộc gọi video", action("video"), mark(map[string]any{"note": "3 phút 4 giây"}), false, call{Video: true, Result: callAnswered, Seconds: 184}, "📹 Cuộc gọi video đến (3:04)"},
		{false, "Cuộc gọi thoại", action("voice"), mark(map[string]any{"note": "10:32"}), false, call{}, "📞 Cuộc gọi thoại đến"},
		{false, "Lan started a video chat", nil, mark(nil), false, call{Video: true, Ring: true}, "📹 Cuộc gọi video đến"},
		{false, "Video chat ended", nil, mark(map[string]any{}), false, call{Video: true, Result: callAnswered}, "📹 Cuộc gọi video đến"},
		{false, "Bạn đã bỏ lỡ cuộc gọi thoại của Lan", nil, mark(map[string]any{}), false, call{Result: callMissed}, "📞 Cuộc gọi thoại nhỡ"},
		{true, "Incoming video call.", action("video"), nil, false, call{Video: true, Ring: true}, "📹 Cuộc gọi video đến"},
		{true, "x", action("group video"), nil, false, call{Video: true, Group: true, Ring: true}, "📹 Cuộc gọi nhóm đến"},
		{true, "x", action("ended timeout"), nil, false, call{Result: callMissed}, "📞 Cuộc gọi thoại nhỡ"},
		{true, "x", action("ended accepted_elsewhere"), nil, false, call{Result: callAnswered}, "📞 Cuộc gọi thoại đến"},
		{true, "Call", action("voice"), mark(map[string]any{"seconds": int64(65), "answered": true}), true, call{Result: callAnswered, Seconds: 65}, "📞 Cuộc gọi thoại đi (1:05)"},
		{true, "Call", action("video"), mark(map[string]any{"declined": true}), false, call{Video: true, Result: callDeclined}, "📹 Cuộc gọi video đến, đã từ chối"},
	} {
		current = messengerService
		if c.linked {
			current = whatsappService
		}
		got := callOf(&event.MessageEventContent{MsgType: event.MsgText, Body: c.body, BeeperActionMessage: c.action}, c.raw)
		if got == nil || *got != c.want {
			t.Errorf("%q: được %+v, cần %+v", c.body, got, c.want)
		} else if got.text(c.mine) != c.text {
			t.Errorf("%q: chữ %q, cần %q", c.body, got.text(c.mine), c.text)
		}
	}
	if callOf(&event.MessageEventContent{Body: "Missed audio call"}, nil) != nil {
		t.Error("tin người dùng gõ không phải cuộc gọi")
	}
}

func TestCallRows(t *testing.T) {
	db, err := openStore(filepath.Join(t.TempDir(), "inbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.db.Close()
	put := func(id string, ts int64, c call) {
		t.Helper()
		m := &message{ID: id, Room: "r", TS: ts, Kind: "text"}
		m.setCall(&c)
		if err := db.putMessage(m); err != nil {
			t.Fatal(err)
		}
	}
	end := func(ts int64, c call) bool {
		t.Helper()
		m := &message{ID: "end", Room: "r", TS: ts}
		m.setCall(&c)
		done, err := db.endCall(m)
		if err != nil {
			t.Fatal(err)
		}
		return done
	}
	if end(500, call{Result: callMissed}) {
		t.Error("chưa đổ chuông thì không có gì để ghi vào")
	}
	put("a", 1000, call{Video: true, Ring: true})
	if m, _ := db.message("a"); m.Kind != "text" || !m.Call.Ring {
		t.Error("đang đổ chuông", m)
	}
	if !end(31000, call{Result: callMissed}) {
		t.Error("phải ghi vào dòng đổ chuông")
	}
	if m, _ := db.message("a"); m.Kind != "text" || *m.Call != (call{Video: true, Result: callMissed}) || m.Body != "📹 Cuộc gọi video nhỡ" {
		t.Error("cuộc gọi nhỡ", m, m.Call)
	}
	if end(40000, call{Result: callMissed}) {
		t.Error("cuộc đã có kết quả thì không bị ghi đè")
	}
	put("b", 50000, call{Ring: true})
	if !end(90000, call{Result: callAnswered}) {
		t.Error("cuộc thứ hai")
	}
	if m, _ := db.message("b"); m.Kind != "notice" || m.Call.Result != callAnswered {
		t.Error("đã nghe máy thì không tính chưa đọc", m)
	}
	// Dòng chữ của bản cũ
	for body, want := range map[string]call{
		"Missed audio call": {Result: callMissed}, "Video call (0:42)": {Video: true, Result: callAnswered, Seconds: 42},
		"Incoming video call. Use the WhatsApp app to answer.": {Video: true}, "Incoming call. Use the WhatsApp app to answer.": {},
	} {
		if got := oldCall(body); got == nil || *got != want {
			t.Error(body, got)
		}
	}
	for _, body := range []string{"Audio call", "Missed audio call nha", "Cuộc gọi nhỡ", ""} {
		if oldCall(body) != nil {
			t.Error("nhầm là cuộc gọi:", body)
		}
	}
}
