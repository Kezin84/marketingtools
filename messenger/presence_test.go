package main

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-meta/pkg/messagix"
	"go.mau.fi/mautrix-meta/pkg/messagix/cookies"
	"go.mau.fi/mautrix-meta/pkg/messagix/table"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
)

func TestPresence(t *testing.T) {
	db, err := openStore(filepath.Join(t.TempDir(), "inbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.db.Close()
	self = "100"
	a := &app{hub: &hub{db: db}}
	ghost := func(uid string) string { return ghostPrefix + uid + ":" + domain }
	for room, users := range map[string][]string{"!lan": {"100", "200"}, "!huy": {"100", "300"}, "!nhom": {"100", "200", "300"}} {
		if err = db.exec(`INSERT INTO rooms (id, dm) VALUES (?,?)`, room, len(users) == 2); err != nil {
			t.Fatal(err)
		}
		for _, u := range users {
			if err = db.exec(`INSERT INTO members (room, user) VALUES (?,?)`, room, ghost(u)); err != nil {
				t.Fatal(err)
			}
		}
	}

	// Kết nối thật của thư viện, không đăng nhập: thử cách nghe ké còn đúng với bản đang dùng
	client := messagix.NewClient(&cookies.Cookies{Platform: types.Facebook}, zerolog.Nop(), &messagix.Config{})
	if a.presence.listen(client) {
		t.Fatal("chưa có hàm xử lý thì không được chen vào")
	}
	passed := 0
	client.SetEventHandler(func(context.Context, any) { passed++ })
	if !a.presence.listen(client) || !a.presence.listen(client) {
		t.Fatal("không nghe được kết nối")
	}
	now := time.Now().UnixMilli()
	seen := now - 20*60_000
	client.HandleEvent(t.Context(), &table.LSTable{LSDeleteThenInsertContactPresence: []*table.LSDeleteThenInsertContactPresence{
		{ContactId: 200, Status: 1, LastActiveTimestampMs: now - 30_000, ExpirationTimestampMs: now + 60_000},
		{ContactId: 300, Status: 1, LastActiveTimestampMs: seen},
		{ContactId: 999, Status: 1},
	}})
	client.HandleEvent(t.Context(), "bản tin khác")
	if passed != 2 {
		t.Fatal("thư viện phải nhận đủ mỗi bản tin đúng một lần", passed)
	}
	res, err := a.getPresence(t.Context(), "!huy")
	if err != nil || len(res.Online) != 1 || res.Online[0] != "!lan" || res.LastSeen != seen || res.Seen["!huy"] != seen || res.Seen["!lan"] != now-30_000 || len(res.Seen) != 2 {
		t.Fatal("chỉ Lan đang hoạt động, Huy rời đi 20 phút trước", err, res)
	}
	client.HandleEvent(t.Context(), &table.LSTable{LSTruncatePresenceDatabase: []*table.LSTruncatePresenceDatabase{{ShouldTruncate: true}}})
	if res, _ = a.getPresence(t.Context(), "!lan"); len(res.Online) != 0 || res.LastSeen != 0 {
		t.Fatal("xóa hết thì không còn ai", res)
	}

	off := contactPresence{status: 1, lastActive: now, expires: now - 1000}
	if off.online(time.Now()) || (contactPresence{lastActive: now}).online(time.Now()) || toMillis(now/1000)/1000 != now/1000 {
		t.Fatal("hết hạn hoặc trạng thái 0 là không hoạt động")
	}
}
