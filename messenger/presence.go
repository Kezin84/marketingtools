package main

import (
	"context"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"time"
	"unsafe"

	"github.com/google/uuid"
	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/messagix"
	"go.mau.fi/mautrix-meta/pkg/messagix/socket"
	"go.mau.fi/mautrix-meta/pkg/messagix/table"
)

const (
	// Web hỏi 30 giây một lần khi đang mở trang tin nhắn. Quá lâu không hỏi là đã rời trang.
	presenceIdle = 90 * time.Second
	// Nhắc lại phòng khi kết nối vừa nối lại
	presenceRemind = 3 * time.Minute
	// Facebook hiện chấm xanh cho người vừa hoạt động trong vài phút
	presenceFresh = 5 * time.Minute
)

type contactPresence struct {
	status, lastActive, expires int64 // mili giây
}

// Trạng thái hoạt động của bạn bè. Thư viện nhận được nhưng không dùng tới, nên phải tự đọc.
type presence struct {
	lock     sync.Mutex
	contacts map[string]contactPresence // theo mã người dùng
	client   *messagix.Client           // kết nối đang được nghe
	asked    time.Time                  // lần cuối web hỏi
	reported time.Time                  // lần cuối báo là đang mở, 0 = đang ẩn
	whatsapp whatsappPresence
}

func toMillis(ts int64) int64 {
	if ts > 0 && ts < 100_000_000_000 {
		return ts * 1000
	}
	return ts
}

func (p *presence) read(tbl *table.LSTable) {
	if tbl == nil || len(tbl.LSDeleteThenInsertContactPresence)+len(tbl.LSTruncatePresenceDatabase) == 0 {
		return
	}
	p.lock.Lock()
	defer p.lock.Unlock()
	for _, t := range tbl.LSTruncatePresenceDatabase {
		if t.ShouldTruncate {
			p.contacts = nil
		}
	}
	if p.contacts == nil {
		p.contacts = map[string]contactPresence{}
	}
	for _, c := range tbl.LSDeleteThenInsertContactPresence {
		p.contacts[strconv.FormatInt(c.ContactId, 10)] = contactPresence{c.Status, toMillis(c.LastActiveTimestampMs), toMillis(c.ExpirationTimestampMs)}
	}
}

// Nghe ké các bản tin của kết nối. Thư viện không cho lấy hàm xử lý đang gắn sẵn nên phải đọc trường ẩn;
// bản sau đổi tên trường thì thôi không nghe, tin nhắn vẫn chạy bình thường.
func (p *presence) listen(client *messagix.Client) bool {
	p.lock.Lock()
	defer p.lock.Unlock()
	if client == p.client {
		return true
	}
	field := reflect.ValueOf(client).Elem().FieldByName("eventHandler")
	if !field.IsValid() || field.Type() != reflect.TypeFor[messagix.EventHandler]() {
		return false
	}
	next := *(*messagix.EventHandler)(unsafe.Pointer(field.UnsafeAddr()))
	if next == nil {
		return false
	}
	client.SetEventHandler(func(ctx context.Context, evt any) {
		if tbl, ok := evt.(*table.LSTable); ok {
			p.read(tbl)
		}
		next(ctx, evt)
	})
	p.client, p.reported = client, time.Time{}
	return true
}

func (c contactPresence) online(now time.Time) bool {
	ms := now.UnixMilli()
	if c.status <= 0 || (c.expires > 0 && c.expires < ms) {
		return false
	}
	return c.lastActive == 0 || ms-c.lastActive < presenceFresh.Milliseconds()
}

func (a *app) metaClient() *messagix.Client {
	if a.br == nil {
		return nil
	}
	for _, login := range a.br.GetAllCachedUserLogins() {
		if meta, ok := login.Client.(*connector.MetaClient); ok && meta.Client != nil && meta.Client.IsConnected() {
			return meta.Client
		}
	}
	return nil
}

// Báo Facebook trang tin nhắn đang mở hay đã đóng, như Messenger trên web. Đang mở thì mới được nhận trạng thái.
func (a *app) reportAppState(ctx context.Context, client *messagix.Client, state table.AppState) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	tbl, err := client.ExecuteTasks(ctx, &socket.ReportAppStateTask{AppState: state, RequestID: uuid.NewString()})
	if err != nil {
		a.br.Log.Debug().Err(err).Msg("Failed to report app state")
		return
	}
	a.presence.read(tbl)
}

func (a *app) watchPresence(ctx context.Context) {
	if current.linked {
		a.watchWhatsAppPresence(ctx)
		return
	}
	client := a.metaClient()
	if client == nil || !a.presence.listen(client) {
		return
	}
	p := &a.presence
	p.lock.Lock()
	enter, leave := p.step()
	p.lock.Unlock()
	if leave {
		a.reportAppState(ctx, client, table.BACKGROUND)
	} else if enter {
		a.reportAppState(ctx, client, table.FOREGROUND)
	}
}

// Có cần báo đang mở, hay báo đã đóng, theo lần cuối web hỏi
func (p *presence) step() (enter, leave bool) {
	idle := p.asked.IsZero() || time.Since(p.asked) > presenceIdle
	enter = !idle && (p.reported.IsZero() || time.Since(p.reported) > presenceRemind)
	leave = idle && !p.reported.IsZero()
	if leave {
		p.reported = time.Time{}
	} else if enter {
		p.reported = time.Now()
	}
	return
}

func (a *app) runPresence(ctx context.Context) {
	tick := time.NewTicker(15 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			a.watchPresence(ctx)
		}
	}
}

type presenceResult struct {
	Online []string `json:"online"`
	// Lần cuối hoạt động của từng phòng riêng, không rõ thì không có
	Seen     map[string]int64 `json:"seen"`
	LastSeen int64            `json:"lastSeen"`
}

func (a *app) getPresence(ctx context.Context, chat string) (*presenceResult, error) {
	a.presence.lock.Lock()
	a.presence.asked = time.Now()
	a.presence.lock.Unlock()
	a.watchPresence(ctx)
	if current.linked {
		a.followWhatsApp(ctx, chat)
	}

	rows, err := a.db.db.Query(`SELECT r.id, m.user FROM rooms r JOIN members m ON m.room=r.id WHERE r.dm=1 AND r.space=0`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	res := &presenceResult{Online: []string{}, Seen: map[string]int64{}}
	now := time.Now()
	a.presence.lock.Lock()
	defer a.presence.lock.Unlock()
	for rows.Next() {
		var room, user string
		if err = rows.Scan(&room, &user); err != nil {
			return nil, err
		}
		if isMe(user) {
			continue
		}
		rest, _ := strings.CutPrefix(user, ghostPrefix)
		c, ok := a.presence.contacts[strings.TrimSuffix(rest, ":"+domain)]
		if !ok {
			continue
		}
		if c.online(now) {
			res.Online = append(res.Online, room)
		}
		if c.lastActive > 0 {
			res.Seen[room] = c.lastActive
		}
		if room == chat {
			res.LastSeen = c.lastActive
		}
	}
	return res, rows.Err()
}
