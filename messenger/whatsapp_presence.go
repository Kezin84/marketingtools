package main

import (
	"context"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"maunium.net/go/mautrix/bridgev2/networkid"

	"go.mau.fi/mautrix-whatsapp/pkg/waid"
)

const (
	// Ngoài người đang mở chat, theo dõi thêm chừng này người vừa nhắn gần đây
	followRecent = 15
	followGap    = 700 * time.Millisecond
	// Vừa mở một cuộc trò chuyện thì chờ WhatsApp trả lời chừng này
	followWait = 1500 * time.Millisecond
)

// WhatsApp chỉ báo trạng thái của người đã xin theo dõi, và chỉ khi chính nick đang mở app.
type whatsappPresence struct {
	client    *whatsmeow.Client // kết nối đang được nghe
	followed  map[string]bool   // người đã xin theo dõi từ lần báo đang mở gần nhất
	following bool              // đang xin theo dõi những người gần đây
}

// Đóng trang hay nối lại thì các lần theo dõi mất hiệu lực, giờ cũ không còn đáng tin
func (p *presence) forgetWhatsApp() {
	p.contacts, p.whatsapp.followed = nil, nil
}

func (a *app) onWhatsAppPresence(client *whatsmeow.Client, raw any) {
	p := &a.presence
	switch evt := raw.(type) {
	case *events.Connected, *events.Disconnected:
		p.lock.Lock()
		p.forgetWhatsApp()
		p.reported = time.Time{}
		p.lock.Unlock()
	case *events.Presence:
		// Một người có hai mã, cuộc trò chuyện có thể mang mã nào cũng được
		from := evt.From.ToNonAD()
		keys := []string{string(waid.MakeUserID(from))}
		var alt types.JID
		if from.Server == types.HiddenUserServer {
			alt, _ = client.Store.LIDs.GetPNForLID(context.Background(), from)
		} else {
			alt, _ = client.Store.LIDs.GetLIDForPN(context.Background(), from)
		}
		if !alt.IsEmpty() {
			keys = append(keys, string(waid.MakeUserID(alt)))
		}
		p.lock.Lock()
		defer p.lock.Unlock()
		if p.contacts == nil {
			p.contacts = map[string]contactPresence{}
		}
		next := contactPresence{}
		if !evt.Unavailable {
			next.status = 1
		} else if !evt.LastSeen.IsZero() {
			next.lastActive = evt.LastSeen.UnixMilli()
		} else if before := p.contacts[keys[0]]; before.status > 0 {
			next.lastActive = time.Now().UnixMilli() // vừa rời đi trước mắt mình
		} else {
			next.lastActive = before.lastActive
		}
		for _, key := range keys {
			p.contacts[key] = next
		}
	}
}

func (a *app) whatsappClient() *whatsmeow.Client {
	login := a.hub.whatsapp()
	if login == nil || login.Client == nil {
		return nil
	}
	client := login.Client
	p := &a.presence
	p.lock.Lock()
	fresh := p.whatsapp.client != client
	if fresh {
		p.whatsapp.client, p.reported = client, time.Time{}
		p.forgetWhatsApp()
	}
	p.lock.Unlock()
	if fresh {
		client.AddEventHandler(func(evt any) { a.onWhatsAppPresence(client, evt) })
	}
	if !client.IsLoggedIn() {
		return nil
	}
	return client
}

func (a *app) watchWhatsAppPresence(ctx context.Context) {
	client := a.whatsappClient()
	if client == nil {
		return
	}
	p := &a.presence
	p.lock.Lock()
	enter, leave := p.step()
	if leave {
		p.forgetWhatsApp()
	}
	p.lock.Unlock()
	state := types.PresenceAvailable
	if leave {
		state = types.PresenceUnavailable
	} else if !enter {
		return
	}
	if err := client.SendPresence(ctx, state); err != nil {
		a.br.Log.Debug().Err(err).Msg("Failed to report WhatsApp presence")
		p.lock.Lock()
		p.reported = time.Time{} // lần sau báo lại
		p.lock.Unlock()
	}
}

// Xin theo dõi một người, trả về true nếu đây là lần đầu
func (a *app) follow(ctx context.Context, client *whatsmeow.Client, user string) bool {
	jid := waid.ParseUserID(networkid.UserID(user))
	if jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
		return false
	}
	p := &a.presence
	p.lock.Lock()
	known := p.whatsapp.followed[user] || p.reported.IsZero()
	if !known {
		if p.whatsapp.followed == nil {
			p.whatsapp.followed = map[string]bool{}
		}
		p.whatsapp.followed[user] = true
	}
	p.lock.Unlock()
	if known {
		return false
	}
	if err := client.SubscribePresence(ctx, jid); err != nil {
		a.br.Log.Debug().Err(err).Msg("Failed to subscribe to WhatsApp presence")
		return false
	}
	return true
}

func (a *app) roomUser(room string) string {
	users, _ := a.db.strings(`SELECT m.user FROM members m JOIN rooms r ON r.id=m.room WHERE r.id=? AND r.dm=1`, room)
	return otherUser(users)
}

func otherUser(users []string) string {
	for _, user := range users {
		if !isMe(user) {
			rest, _ := strings.CutPrefix(user, ghostPrefix)
			return strings.TrimSuffix(rest, ":"+domain)
		}
	}
	return ""
}

// Theo dõi người đang mở chat và những người vừa nhắn gần đây
func (a *app) followWhatsApp(ctx context.Context, chat string) {
	client := a.whatsappClient()
	if client == nil {
		return
	}
	p := &a.presence
	if user := a.roomUser(chat); user != "" && a.follow(ctx, client, user) {
		for end := time.Now().Add(followWait); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
			p.lock.Lock()
			_, ok := p.contacts[user]
			p.lock.Unlock()
			if ok {
				break
			}
		}
	}
	p.lock.Lock()
	busy := p.whatsapp.following
	p.whatsapp.following = true
	p.lock.Unlock()
	if busy {
		return
	}
	go func() {
		defer func() {
			p.lock.Lock()
			p.whatsapp.following = false
			p.lock.Unlock()
		}()
		rooms, _ := a.db.strings(`SELECT r.id FROM rooms r JOIN messages m ON m.room=r.id
			WHERE r.dm=1 AND r.space=0 AND m.mine=0 GROUP BY r.id ORDER BY MAX(m.ts) DESC LIMIT ?`, followRecent)
		for _, room := range rooms {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			sent := a.follow(ctx, client, a.roomUser(room))
			cancel()
			if sent {
				time.Sleep(followGap)
			}
		}
	}()
}
