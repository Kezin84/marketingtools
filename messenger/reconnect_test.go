package main

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"maunium.net/go/mautrix/bridgev2/database"
)

// Rớt mạng đúng lúc đang nối thì thư viện báo lỗi lạ rồi nằm im. Phải tự nối lại, nhiều lần liền cũng được.
// Thư viện không cho chờ dưới 1 phút nên bài này chậm, chỉ chạy khi đặt TELEHUB_SLOW=1.
func TestReconnectAfterUnknownError(t *testing.T) {
	if os.Getenv("TELEHUB_SLOW") != "1" {
		t.Skip("bài chậm")
	}
	defer func(old time.Duration, s service) { reconnectAfter, current = old, s }(reconnectAfter, current)
	reconnectAfter, current = time.Minute, instagramService
	dir, ctx := t.TempDir(), context.Background()
	db, err := openStore(filepath.Join(dir, "inbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := openSession(filepath.Join(dir, "session.db"))
	if err != nil {
		t.Fatal(err)
	}
	states := make(chan string, 20)
	h := &hub{db: db, mediaDir: dir, emit: func(v any) {
		if m := v.(map[string]any); m["event"] == "state" {
			h, _ := m["state"].(string)
			states <- h
		}
	}}
	fb := &fakeFB{}
	br := newBridge(session, zerolog.Nop(), h, fb, "")
	h.hasHistory = func() bool { return false }
	if err = br.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { br.Stop(); session.Close(); db.db.Close() })
	user, err := br.GetUserByMXID(ctx, meID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = user.NewLogin(ctx, &database.UserLogin{ID: "100"}, nil); err != nil {
		t.Fatal(err)
	}
	fb.down.Store(2)
	fb.login.Client.Connect(ctx)
	for got := []string{}; ; {
		select {
		case s := <-states:
			if got = append(got, s); s == "CONNECTED" {
				if len(got) < 2 {
					t.Fatal("chưa thấy lỗi mà đã nối", got)
				}
				t.Log("đúng: tự nối lại", got)
				return
			}
		case <-time.After(2 * time.Minute):
			t.Fatal("SAI: không tự nối lại", got)
		}
	}
}
