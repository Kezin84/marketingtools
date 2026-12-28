package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/util/configupgrade"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"
	"maunium.net/go/mautrix/bridgev2/status"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
	"maunium.net/go/mautrix/mediaproxy"

	"go.mau.fi/mautrix-meta/pkg/metaid"
	"go.mau.fi/mautrix-meta/pkg/msgconv/textfmt"
)

// Facebook giả: cùng giao diện với mautrix-meta, để thử phần ghi và đọc tin mà không cần nick thật.
type fakeFB struct {
	down      atomic.Int32 // còn bao nhiêu lần nối bị lỗi lạ
	login     *bridgev2.UserLogin
	mu        sync.Mutex
	sent      []*bridgev2.MatrixMessage
	reacted   []string
	unreacted int
	seen      int
	opened    int
	removed   []string
	renamed   []string
	fail      error
}

var (
	_ bridgev2.DirectMediableNetwork         = (*fakeFB)(nil)
	_ bridgev2.BackfillingNetworkAPI         = (*fakeClient)(nil)
	_ bridgev2.ReactionHandlingNetworkAPI    = (*fakeClient)(nil)
	_ bridgev2.ReadReceiptHandlingNetworkAPI = (*fakeClient)(nil)
	_ bridgev2.RedactionHandlingNetworkAPI   = (*fakeClient)(nil)
	_ bridgev2.IdentifierResolvingNetworkAPI = (*fakeClient)(nil)
	_ bridgev2.UserSearchingNetworkAPI       = (*fakeClient)(nil)
	_ bridgev2.StickerImportingNetworkAPI    = (*fakeClient)(nil)
	_ bridgev2.RoomNameHandlingNetworkAPI    = (*fakeClient)(nil)
)

func (f *fakeFB) Init(*bridgev2.Bridge)       {}
func (f *fakeFB) Start(context.Context) error { return nil }
func (f *fakeFB) GetName() bridgev2.BridgeName {
	return bridgev2.BridgeName{DisplayName: "Fake", NetworkID: "fake", BeeperBridgeType: "fake"}
}
func (f *fakeFB) GetDBMetaTypes() database.MetaTypes {
	return database.MetaTypes{UserLogin: func() any { return &metaid.UserLoginMetadata{} }, Ghost: func() any { return &metaid.GhostMetadata{} }}
}
func (f *fakeFB) SetUseDirectMedia() {}
func (f *fakeFB) Download(context.Context, networkid.MediaID, map[string]string) (mediaproxy.GetMediaResponse, error) {
	return &mediaproxy.GetMediaResponseData{Reader: nopCloser{strings.NewReader("\x89PNG\r\n\x1a\nxxxx")}}, nil
}

type nopCloser struct{ *strings.Reader }

func (nopCloser) Close() error { return nil }

func (f *fakeFB) GetCapabilities() *bridgev2.NetworkGeneralCapabilities {
	return &bridgev2.NetworkGeneralCapabilities{}
}
func (f *fakeFB) GetConfig() (string, any, configupgrade.Upgrader) { return "", nil, nil }
func (f *fakeFB) LoadUserLogin(_ context.Context, l *bridgev2.UserLogin) error {
	l.Client = &fakeClient{f}
	f.login = l
	room.Receiver, me.SenderLogin, me.Sender = l.ID, l.ID, networkid.UserID(l.ID)
	return nil
}
func (f *fakeFB) GetLoginFlows() []bridgev2.LoginFlow { return nil }
func (f *fakeFB) CreateLogin(_ context.Context, user *bridgev2.User, flow string) (bridgev2.LoginProcess, error) {
	if current.linked {
		return &fakeLink{fakeLogin: fakeLogin{fb: f, user: user}, phone: flow == "phone"}, nil
	}
	return &fakeLogin{fb: f, user: user, left: 5}, nil
}
func (f *fakeFB) GetBridgeInfoVersion() (int, int) { return 1, 1 }

type fakeClient struct{ *fakeFB }

func (c *fakeClient) Connect(context.Context) {
	if c.down.Add(-1) >= 0 {
		c.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateUnknownError, Error: "meta-connect-error"})
		return
	}
	c.login.BridgeState.Send(status.BridgeState{StateEvent: status.StateConnected})
}
func (c *fakeClient) Disconnect()                                           {}
func (c *fakeClient) IsLoggedIn() bool                                      { return true }
func (c *fakeClient) LogoutRemote(context.Context)                          {}
func (c *fakeClient) IsThisUser(_ context.Context, u networkid.UserID) bool { return u == me.Sender }
func (c *fakeClient) GetCapabilities(context.Context, *bridgev2.Portal) *event.RoomFeatures {
	return &event.RoomFeatures{ID: "x", Reply: event.CapLevelFullySupported, Reaction: event.CapLevelFullySupported,
		File: event.FileFeatureMap{
			event.MsgImage:      {MimeTypes: map[string]event.CapabilitySupportLevel{"*/*": event.CapLevelFullySupported}, MaxSize: maxFileSize},
			event.CapMsgSticker: {MimeTypes: map[string]event.CapabilitySupportLevel{"image/webp": event.CapLevelFullySupported}, MaxSize: maxFileSize},
		}}
}

const trayURL = "facebook://sticker-pack/11"

func (c *fakeClient) ListImagePacks(context.Context) ([]*event.ImagePackMetadata, error) {
	return []*event.ImagePackMetadata{
		{DisplayName: "Mèo", AvatarURL: localURI + "icon", BridgedPack: &event.BridgedStickerPack{Network: "facebook", URL: trayURL}},
		{DisplayName: "Không có mã"},
	}, c.fail
}
func (c *fakeClient) DownloadImagePack(_ context.Context, url string) (*bridgev2.ImportedImagePack, error) {
	if url != trayURL {
		return nil, os.ErrNotExist
	}
	img := func(sid string) *event.ImagePackImage {
		return &event.ImagePackImage{URL: id.ContentURIString(localURI + "f" + sid), Body: "mèo cười", Info: &event.FileInfo{MimeType: "image/webp", Width: 96, Height: 80,
			BridgedSticker: &event.BridgedSticker{Network: "facebook", ID: sid, PackURL: url}}}
	}
	return &bridgev2.ImportedImagePack{Content: &event.ImagePackEventContent{Metadata: event.ImagePackMetadata{DisplayName: "Mèo", BridgedPack: &event.BridgedStickerPack{URL: url}},
		Images: map[string]*event.ImagePackImage{"100": img("100"), "9": img("9"), "20": img("20"), "x": {Body: "hỏng"}}}}, nil
}

func ptr[T any](v T) *T { return &v }

func (c *fakeClient) GetChatInfo(_ context.Context, p *bridgev2.Portal) (*bridgev2.ChatInfo, error) {
	other := networkid.UserID(p.ID)
	return &bridgev2.ChatInfo{Type: ptr(database.RoomTypeDM), CanBackfill: true, Members: &bridgev2.ChatMemberList{
		IsFull: true, OtherUserID: other,
		Members: []bridgev2.ChatMember{{EventSender: me, Membership: event.MembershipJoin}, {EventSender: bridgev2.EventSender{Sender: other}, Membership: event.MembershipJoin}},
	}}, nil
}
func (c *fakeClient) ResolveIdentifier(ctx context.Context, user string, _ bool) (*bridgev2.ResolveIdentifierResponse, error) {
	if c.fail != nil {
		return nil, c.fail
	}
	if current.linked { // số lẻ là số không dùng WhatsApp
		if strings.HasPrefix(user, "+") {
			if strings.ContainsAny(user[len(user)-1:], "13579") {
				return nil, fmt.Errorf("the server said %s is not on WhatsApp", user)
			}
			user = "lid-" + user[len(user)-6:]
		}
	}
	c.opened++
	ghost, err := c.login.Bridge.GetGhostByID(ctx, networkid.UserID(user))
	return &bridgev2.ResolveIdentifierResponse{UserID: networkid.UserID(user), Ghost: ghost,
		Chat: &bridgev2.CreateChatResponse{PortalKey: networkid.PortalKey{ID: networkid.PortalID(user), Receiver: room.Receiver}}}, err
}
func (c *fakeClient) SearchUsers(ctx context.Context, query string) ([]*bridgev2.ResolveIdentifierResponse, error) {
	var out []*bridgev2.ResolveIdentifierResponse
	for user, name := range map[networkid.UserID]string{"100": "toi.shop", "300": "minh.shop"} {
		if !strings.Contains(name, query) {
			continue
		}
		ghost, err := c.login.Bridge.GetGhostByID(ctx, user)
		if err != nil {
			return nil, err
		}
		out = append(out, &bridgev2.ResolveIdentifierResponse{UserID: user, Ghost: ghost,
			UserInfo: &bridgev2.UserInfo{Name: ptr("Minh"), Identifiers: []string{"instagram:" + name}}})
	}
	return out, nil
}
func (c *fakeClient) GetUserInfo(_ context.Context, g *bridgev2.Ghost) (*bridgev2.UserInfo, error) {
	name := map[networkid.UserID]string{"100": "Tôi", "200": "Lan", "300": "Minh"}[g.ID]
	if name == "" {
		name = "Khách " + string(g.ID)
	}
	return &bridgev2.UserInfo{Name: &name, Avatar: &bridgev2.Avatar{ID: "a", MXC: directURI + "YXZh", Hash: [32]byte{1}}}, nil
}
func (c *fakeClient) HandleMatrixMessage(ctx context.Context, msg *bridgev2.MatrixMessage) (*bridgev2.MatrixMessageResponse, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.fail != nil {
		return nil, c.fail
	}
	if msg.Content.URL != "" {
		data, err := msg.Portal.Bridge.Bot.DownloadMedia(ctx, msg.Content.URL, nil)
		if err != nil || !bytes.HasPrefix(data, []byte("ANH")) {
			return nil, os.ErrInvalid
		}
	}
	c.sent = append(c.sent, msg)
	return &bridgev2.MatrixMessageResponse{DB: &database.Message{ID: networkid.MessageID("out" + msg.Content.Body), SenderID: me.Sender, Timestamp: time.Now()}}, nil
}
func (c *fakeClient) PreHandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (bridgev2.MatrixReactionPreResponse, error) {
	return bridgev2.MatrixReactionPreResponse{SenderID: me.Sender, Emoji: msg.Content.RelatesTo.Key, MaxReactions: 1}, nil
}
func (c *fakeClient) HandleMatrixReaction(_ context.Context, msg *bridgev2.MatrixReaction) (*database.Reaction, error) {
	c.reacted = append(c.reacted, string(msg.TargetMessage.ID)+msg.PreHandleResp.Emoji)
	return &database.Reaction{}, nil
}
func (c *fakeClient) HandleMatrixReactionRemove(context.Context, *bridgev2.MatrixReactionRemove) error {
	c.unreacted++
	return nil
}
func (c *fakeClient) HandleMatrixMessageRemove(_ context.Context, msg *bridgev2.MatrixMessageRemove) error {
	if c.fail != nil {
		return c.fail
	}
	c.removed = append(c.removed, string(msg.TargetMessage.ID))
	return nil
}
func (c *fakeClient) HandleMatrixRoomName(_ context.Context, msg *bridgev2.MatrixRoomName) (bool, error) {
	if c.fail != nil {
		return false, c.fail
	}
	c.renamed = append(c.renamed, msg.Content.Name)
	return true, nil
}
func (c *fakeClient) HandleMatrixReadReceipt(context.Context, *bridgev2.MatrixReadReceipt) error {
	c.seen++
	return nil
}
func (c *fakeClient) FetchMessages(_ context.Context, p bridgev2.FetchMessagesParams) (*bridgev2.FetchMessagesResponse, error) {
	resp := &bridgev2.FetchMessagesResponse{Forward: p.Forward, MarkRead: true}
	if p.AnchorMessage == nil {
		resp.Messages = []*bridgev2.BackfillMessage{{ConvertedMessage: text("lịch sử cũ"), Sender: lan, ID: "h1", Timestamp: time.Now().Add(-48 * time.Hour),
			Reactions: []*bridgev2.BackfillReaction{{Sender: me, Emoji: "❤️"}}}}
	}
	return resp, nil
}

var (
	me   = bridgev2.EventSender{IsFromMe: true, SenderLogin: "100", Sender: "100"}
	lan  = bridgev2.EventSender{Sender: "200"}
	room = networkid.PortalKey{ID: "200", Receiver: "100"}
)

func text(s string) *bridgev2.ConvertedMessage {
	return &bridgev2.ConvertedMessage{Parts: []*bridgev2.ConvertedMessagePart{{Type: event.EventMessage, Content: &event.MessageEventContent{MsgType: event.MsgText, Body: s}}}}
}

func meta(t bridgev2.RemoteEventType, from bridgev2.EventSender) simplevent.EventMeta {
	return simplevent.EventMeta{Type: t, PortalKey: room, Sender: from, CreatePortal: true, Timestamp: time.Now()}
}

func TestInbox(t *testing.T) {
	dir := t.TempDir()
	ctx := context.Background()
	log := zerolog.New(zerolog.NewTestWriter(t)).Level(zerolog.WarnLevel)
	db, err := openStore(filepath.Join(dir, "inbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := openSession(filepath.Join(dir, "session.db"))
	if err != nil {
		t.Fatal(err)
	}
	var evLock sync.Mutex
	pushes := []*message{}
	mediaDir := filepath.Join(dir, "media")
	_ = os.Mkdir(mediaDir, 0o700)
	h := &hub{db: db, mediaDir: mediaDir, emit: func(v any) {
		evLock.Lock()
		defer evLock.Unlock()
		if m := v.(map[string]any); m["event"] == "message" {
			pushes = append(pushes, m["message"].(*message))
		}
	}}
	fb := &fakeFB{}
	br := newBridge(session, log, h, fb, "")
	a := &app{hub: h}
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
	self = "100"
	fb.login.Client.Connect(ctx)

	must := func(ok bool, what string, got ...any) {
		t.Helper()
		if !ok {
			t.Fatal("SAI:", what, got)
		}
		t.Log("đúng:", what)
	}
	push := func(evt bridgev2.RemoteEvent) {
		t.Helper()
		if res := fb.login.QueueRemoteEvent(evt); !res.Success {
			t.Fatalf("%+v", res)
		}
		time.Sleep(150 * time.Millisecond)
	}
	chatOne := func() *chat {
		t.Helper()
		list, err := db.chats(time.Now().UnixMilli())
		if err != nil || len(list) != 1 {
			t.Fatal("cần đúng 1 phòng", err, len(list))
		}
		return list[0]
	}
	all := func() []*message {
		t.Helper()
		list, err := db.messages(chatOne().ID, 0, "", 100)
		if err != nil {
			t.Fatal(err)
		}
		return list
	}

	push(&simplevent.PreConvertedMessage{EventMeta: meta(bridgev2.RemoteEventMessage, lan), ID: "m1", Data: text("chào anh")})
	// Gửi, thả cảm xúc, báo đã xem đều chạy nền
	settle := func(err error) bool {
		time.Sleep(150 * time.Millisecond)
		return err == nil
	}
	send := func(p *params) *message {
		t.Helper()
		res, err := a.send(ctx, p)
		if !settle(err) {
			t.Fatal(err)
		}
		m, err := db.message(res.(*message).ID)
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	c := chatOne()
	must(c.Name == "Lan" && c.DM && c.Avatar != "", "tên và ảnh người nhắn", c)
	must(c.Unread == 1 && c.Last.Body == "chào anh" && !c.Last.Mine, "1 tin chưa đọc", c.Unread, c.Last)
	must(len(pushes) == 1 && pushes[0].Name == "Lan", "báo đúng 1 lần", len(pushes))
	list := all()
	must(len(list) == 2 && list[0].Body == "lịch sử cũ" && len(list[0].Reactions) == 1 && list[0].Reactions[0].Mine, "có lịch sử cũ và cảm xúc của mình", list)

	must(settle(a.read(ctx, &params{Chat: c.ID})) && chatOne().Unread == 0 && fb.seen == 0, "mở xem không báo Đã xem")
	must(settle(a.read(ctx, &params{Chat: c.ID, Seen: true})) && fb.seen == 1, "bấm nút mới báo Đã xem", fb.seen)

	res := send(&params{Chat: c.ID, Text: "vâng em", ReplyTo: chatOne().Last.ID})
	must(res.Status == "sent" && len(fb.sent) == 1 && fb.sent[0].ReplyTo != nil && fb.sent[0].ReplyTo.ID == "m1", "gửi trả lời", res)
	must(len(all()) == 3 && all()[2].Mine, "tin gửi không bị nhân đôi", len(all()))

	fb.fail = os.ErrDeadlineExceeded
	res = send(&params{Chat: c.ID, Text: "hỏng"})
	must(res.Status == "failed" && res.Error != "", "gửi lỗi thì báo lỗi", res)
	fb.fail = nil

	pic := filepath.Join(dir, "a.png")
	_ = os.WriteFile(pic, []byte("ANH..."), 0o600)
	res = send(&params{Chat: c.ID, File: pic, Name: "a.png", Mime: "image/png"})
	must(res.Status == "sent" && res.Kind == "image" && res.Body == "", "gửi ảnh", res)

	packs, err := a.stickerPacks(ctx)
	must(err == nil && len(packs) == 1 && packs[0].Title == "Mèo" && packs[0].URL == trayURL && packs[0].Avatar != "", "các bộ nhãn dán của nick", packs, err)
	opened, err := a.stickerPack(ctx, trayURL)
	items, _ := opened.(map[string]any)["items"].([]packItem)
	must(err == nil && len(items) == 3 && items[0].ID == "9" && items[2].ID == "100" && items[0].Pack == trayURL && items[0].Label == "mèo cười" && items[0].Height == 80, "mở một bộ, đúng thứ tự, bỏ hình hỏng", items, err)
	_, err = a.stickerPack(ctx, "facebook://sticker-pack/0")
	must(err != nil, "bộ lạ thì báo lỗi")
	mark := func() *event.BridgedSticker { return fb.sent[len(fb.sent)-1].Content.Info.BridgedSticker }
	res = send(&params{Chat: c.ID, File: pic, Name: "s.webp", Mime: "image/webp", Width: 96, Height: 96, Sticker: &sticker{Network: "facebook", ID: "9", Pack: trayURL}})
	must(res.Status == "sent" && res.Kind == "sticker" && res.Sticker != nil && res.Sticker.ID == "9" && res.Body == "", "gửi nhãn dán", res)
	must(fb.sent[len(fb.sent)-1].Event.Type == event.EventSticker && mark().PackURL == trayURL && mark().ID == "9", "đi đúng dạng nhãn dán", mark())
	send(&params{Chat: c.ID, File: pic, Name: "s.webp", Mime: "image/webp", Sticker: &sticker{Network: "facebook", ID: "77", Pack: "facebook://sticker-pack/99"}})
	must(mark().ID == "77" && mark().PackURL == trayURL, "bộ không có trong khay vẫn gửi dạng nhãn dán", mark())
	res = send(&params{Chat: c.ID, File: pic, Name: "s.jpg", Mime: "image/jpeg", Sticker: &sticker{}})
	must(res.Status == "sent" && res.Kind == "image", "loại ảnh không làm nhãn dán được thì gửi như ảnh", res)
	res = send(&params{Chat: c.ID, File: pic, Name: "s.webp", Mime: "image/webp", Sticker: &sticker{}})
	must(res.Kind == "sticker" && mark() == nil && res.Sticker == nil, "nhãn dán đã lưu, không rõ bộ", res)
	res = send(&params{Chat: c.ID, File: pic, Name: "g.gif", Mime: "image/gif", GIF: true, Width: 200, Height: 100})
	must(res.Kind == "image" && res.GIF && res.Width == 200, "gửi GIF", res)
	fb.fail = os.ErrDeadlineExceeded
	res = send(&params{Chat: c.ID, File: pic, Name: "s.webp", Mime: "image/webp", Sticker: &sticker{}})
	must(res.Status == "failed" && res.Error != "", "nhãn dán gửi lỗi thì báo lỗi", res)
	fb.fail = nil
	_ = db.exec("DELETE FROM messages WHERE kind='sticker' OR mime IN ('image/gif','image/jpeg')")

	m1 := list[1].ID
	must(settle(a.react(ctx, &params{Message: m1, Emoji: "👍"})) && len(fb.reacted) == 1 && all()[1].Reactions[0].Emoji == "👍", "thả cảm xúc", fb.reacted)
	must(settle(a.react(ctx, &params{Message: m1, Emoji: "😂"})) && len(all()[1].Reactions) == 1 && all()[1].Reactions[0].Emoji == "😂", "đổi cảm xúc", all()[1].Reactions)
	must(settle(a.react(ctx, &params{Message: m1})) && len(all()[1].Reactions) == 0 && fb.unreacted == 1, "bỏ cảm xúc", fb.unreacted)
	push(&simplevent.Reaction{EventMeta: meta(bridgev2.RemoteEventReaction, lan), TargetMessage: "outvâng em", Emoji: "😮"})
	must(len(all()[2].Reactions) == 1 && !all()[2].Reactions[0].Mine && all()[2].Reactions[0].Name == "Lan", "Lan thả cảm xúc", all()[2].Reactions)

	push(&simplevent.Receipt{EventMeta: meta(bridgev2.RemoteEventReadReceipt, lan), LastTarget: "outvâng em"})
	must(chatOne().OtherReadTS >= all()[2].TS, "Lan đã xem", chatOne().OtherReadTS, all()[2].TS)

	push(&simplevent.PreConvertedMessage{EventMeta: meta(bridgev2.RemoteEventMessage, me), ID: "m2", Data: text("nhắn từ máy khác")})
	last := chatOne()
	must(last.Last.Mine && last.Unread == 0 && len(pushes) == 1, "tin mình gửi từ máy khác không báo", last.Last, len(pushes))

	push(&simplevent.MessageRemove{EventMeta: meta(bridgev2.RemoteEventMessageRemove, lan), TargetMessage: "m1"})
	must(all()[1].Deleted && all()[1].Body == "", "thu hồi thì mất nội dung", all()[1])

	uri := directURI + base64.RawURLEncoding.EncodeToString([]byte("anh1"))
	path, mimeType, _, err := h.media(ctx, uri)
	must(err == nil && mimeType == "image/png", "tải ảnh khi mở xem", err, mimeType)
	again, _, _, err := h.media(ctx, uri)
	must(err == nil && again == path, "lần sau lấy từ máy", err)

	page, _ := db.messages(c.ID, all()[2].TS, all()[2].ID, 1)
	must(len(page) == 1 && page[0].ID == all()[1].ID, "tải thêm tin cũ", page)
	must(h.state.StateEvent == status.StateConnected, "trạng thái kết nối", h.state.StateEvent)

	count := len(all())
	mine := all()[2].ID
	must(a.remove(ctx, &params{Message: all()[0].ID, All: true}) != nil && len(fb.removed) == 0, "không thu hồi tin của người khác")
	fb.fail = os.ErrDeadlineExceeded
	must(a.remove(ctx, &params{Message: mine, All: true}) != nil && !all()[2].Deleted, "thu hồi lỗi thì tin còn nguyên", all()[2])
	fb.fail = nil
	must(a.remove(ctx, &params{Message: mine, All: true}) == nil && all()[2].Deleted && len(fb.removed) == 1 && fb.removed[0] == "outvâng em", "thu hồi với mọi người", fb.removed)
	must(a.remove(ctx, &params{Message: mine, All: true}) != nil && len(fb.removed) == 1, "không thu hồi hai lần")
	newest := chatOne().Last.ID
	must(a.remove(ctx, &params{Message: newest}) == nil && len(all()) == count-1 && len(fb.removed) == 1, "xóa khỏi TeleHub không đụng tới Facebook", len(all()))
	must(chatOne().Last.ID != newest, "tin đã xóa không còn ở danh sách", chatOne().Last)
	_ = db.putMessage(&message{ID: newest, Room: c.ID, TS: 1, Kind: "text", Body: "x"})
	_ = db.redact(newest)
	must(len(all()) == count-1, "tải lại lịch sử thì tin đã xóa không hiện lại", len(all()))

	open := func(user string) (map[string]string, error) {
		out, err := a.open(ctx, user)
		time.Sleep(150 * time.Millisecond)
		got, _ := out.(map[string]string)
		return got, err
	}
	for _, bad := range []string{"", "abc", "10 0", "100"} {
		_, err = open(bad)
		must(err != nil && fb.opened == 0, "không mở với UID sai hoặc chính mình", bad)
	}
	found, err := a.search(ctx, " @shop ")
	people, _ := found.([]person)
	must(err == nil && len(people) == 1 && people[0].ID == "300" && people[0].Username == "minh.shop" && people[0].Name == "Minh", "tìm người theo tên, bỏ chính mình", people, err)
	_, err = a.search(ctx, " @ ")
	must(err != nil, "tên trống thì không tìm")
	ghost, err := a.br.GetExistingGhostByID(ctx, "200")
	must(err == nil && ghost != nil, "có hồ sơ khách", err)
	was := ghost.Metadata
	ghost.Metadata = &metaid.GhostMetadata{Username: "u200", IGID: "9200"}
	inRoom, err := a.members(ctx, c.ID)
	ghost.Metadata = was
	must(err == nil && len(inRoom) == 1 && inRoom[0].Name == "Lan" && inRoom[0].Username == "u200" && inRoom[0].UID == "9200", "thành viên kèm tên người dùng và mã thật", inRoom, err)
	old, err := open("200")
	must(err == nil && old["chat"] == c.ID && old["name"] == "Lan", "người đã nhắn thì về đúng phòng cũ", old, err)
	fresh, err := open("300")
	must(err == nil && fresh["chat"] != "" && fresh["chat"] != c.ID && fresh["name"] == "Minh", "người mới thì có phòng mới và tên", fresh, err)
	res = send(&params{Chat: fresh["chat"], Text: "chào Minh"})
	must(res.Status == "sent" && fb.sent[len(fb.sent)-1].Portal.ID == "300", "gửi được cho người mới", res)
	fwd := text("tin gốc")
	fwd.Parts[0].Extra = map[string]any{forwardedKey: true}
	push(&simplevent.PreConvertedMessage{EventMeta: meta(bridgev2.RemoteEventMessage, lan), ID: "m9", Data: fwd})
	list, _ = db.messages(c.ID, 0, "", 100)
	must(list[len(list)-1].Forwarded && !list[len(list)-2].Forwarded, "tin chuyển tiếp được đánh dấu", list[len(list)-1])
	res = send(&params{Chat: c.ID, Text: "chào\n😀 @Lan & <b>  nhé", Mentions: []mention{{ID: ghostPrefix + "200:" + domain, Offset: 8, Length: 4}, {ID: ghostPrefix + "999:" + domain, Offset: 0, Length: 4}}})
	sent := fb.sent[len(fb.sent)-1]
	out, tags := textfmt.NewMatrixParser(br).Parse(ctx, sent.Content, sent.Portal)
	must(res.Status == "sent" && res.Body == "chào\n😀 @Lan & <b>  nhé" && len(sent.Content.Mentions.UserIDs) == 1, "tin có tag giữ nguyên chữ", res)
	must(out == "chào\n😀 @Lan & <b> nhé" && len(tags) == 1 && tags[0].ID == 200 && tags[0].Offset == 8 && tags[0].Length == 4, "gửi đi thành tag thật, đúng chỗ", out, tags)
	fb.fail = os.ErrDeadlineExceeded
	_, err = open("400")
	must(err != nil, "không mở được thì báo lỗi")
	fb.fail = nil
	rename := func(chat, name string) error {
		raw, _ := json.Marshal(map[string]string{"chat": chat, "name": name})
		_, err := a.handle(ctx, &request{Method: "rename", Params: raw})
		return err
	}
	portal, _ := br.GetPortalByMXID(ctx, id.RoomID(c.ID))
	nameOf := func() (name string) {
		_ = db.db.QueryRow(`SELECT name FROM rooms WHERE id=?`, c.ID).Scan(&name)
		return
	}
	before := nameOf()
	must(rename(c.ID, "Tên mới") != nil && nameOf() == before, "chat riêng thì không đổi tên được")
	must(rename("!la:local", "Tên mới") != nil, "phòng lạ thì báo lỗi")
	portal.RoomType = database.RoomTypeDefault
	fb.fail = os.ErrPermission
	must(rename(c.ID, "Tên mới") != nil && nameOf() == before, "nền tảng không cho thì giữ tên cũ")
	fb.fail = nil
	err = rename(c.ID, "Tên mới")
	must(err == nil && nameOf() == "Tên mới" && slices.Equal(fb.renamed, []string{"Tên mới"}), "đổi được tên nhóm", err)
	portal.RoomType = database.RoomTypeDM
}

func TestServices(t *testing.T) {
	defer func() { current = messengerService }()
	for platform, name := range map[string]string{"": "Facebook", "messenger": "Facebook", "instagram": "Instagram", "whatsapp": "WhatsApp"} {
		if err := pickService(platform); err != nil || current.name != name {
			t.Fatal(platform, current.name, err)
		}
		conn, err := current.setup()
		if err != nil {
			t.Fatal(platform, err)
		}
		if _, ok := conn.(bridgev2.DirectMediableNetwork); !ok {
			t.Fatal("thiếu phần tải ảnh", platform)
		}
		if current.linked {
			continue
		}
		if _, err = conn.CreateLogin(context.Background(), nil, current.flow); err != nil {
			t.Fatal("cách đăng nhập không còn", platform, err)
		}
	}
	if pickService("threads") == nil {
		t.Fatal("nền tảng lạ phải báo lỗi")
	}
}

func TestGroupPeople(t *testing.T) {
	db, err := openStore(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.db.Close()
	defer func(old string) { self = old }(self)
	self = "100"
	user := func(n string) string { return ghostPrefix + n + ":" + domain }
	_ = db.exec("INSERT INTO rooms (id,name) VALUES ('!g','Nhóm')")
	for _, p := range [][3]string{{"100", "Tôi", "mxc://local/me"}, {"1", "Lan", ""}, {"2", "Minh", "mxc://local/m"}, {"3", "An", "mxc://local/a"}, {"4", "Hà", "mxc://local/h"}} {
		_ = db.exec("INSERT INTO profiles (user,name,avatar) VALUES (?,?,?)", user(p[0]), p[1], p[2])
	}
	_ = db.putMessage(&message{ID: "a", Room: "!g", TS: 5, Kind: "text", Body: "x", Sender: user("2")})
	list, err := db.members("!g")
	if err != nil || len(list) != 1 || list[0].Name != "Minh" {
		t.Fatal("chưa có thành viên thì lấy người đã nhắn", list, err)
	}
	for _, n := range []string{"100", "1", "2", "3", "4"} {
		_ = db.exec("INSERT INTO members (room,user) VALUES ('!g',?)", user(n))
	}
	if list, err = db.members("!g"); err != nil || len(list) != 4 || list[0].Name != "An" {
		t.Fatal("danh sách để tag, không có mình", list, err)
	}
	chats, err := db.chats(0)
	if err != nil || len(chats) != 1 || strings.Join(chats[0].Faces, " ") != "mxc://local/m mxc://local/a" || chats[0].Last.Avatar != "mxc://local/m" {
		t.Fatal("ảnh ghép của nhóm và ảnh người nhắn", chats, err)
	}
}

func TestSeenBy(t *testing.T) {
	db, err := openStore(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.db.Close()
	defer func(old string) { self = old }(self)
	self = "100"
	user := func(n string) string { return ghostPrefix + n + ":" + domain }
	_ = db.exec("INSERT INTO rooms (id,name,dm) VALUES ('!g','Nhóm',0), ('!d','Lan',1)")
	for id, name := range map[string]string{"1": "Lan", "2": "Minh", "3": "An"} {
		_ = db.exec("INSERT INTO profiles (user,name,avatar) VALUES (?,?,?)", user(id), name, "mxc://local/"+id)
	}
	put := func(id, room, sender string, ts int64, x extra) {
		_ = db.putMessage(&message{ID: id, Room: room, TS: ts, Kind: "text", Body: id, Sender: user(sender), Mine: sender == self, extra: x})
	}
	look := func(room string) *chat {
		list, err := db.chats(0)
		if err != nil {
			t.Fatal(err)
		}
		for _, c := range list {
			if c.ID == room {
				return c
			}
		}
		return nil
	}
	h := &hub{db: db, emit: func(any) {}}
	read := func(who, room, msg string) {
		_ = (&intent{h, id.UserID(user(who))}).MarkRead(context.Background(), id.RoomID(room), id.EventID(msg), time.UnixMilli(99))
	}
	put("a", "!g", "1", 5, extra{})
	put("b", "!g", "100", 10, extra{})
	if c := look("!g"); c.SeenBy != nil || c.OtherReadTS >= 10 {
		t.Fatal("chưa ai xem", c)
	}
	read("100", "!g", "b")
	read("1", "!g", "a")
	if c := look("!g"); c.SeenBy != nil {
		t.Fatal("mình xem hoặc xem tin cũ hơn thì không tính", c.SeenBy)
	}
	read("1", "!g", "b")
	put("c", "!g", "2", 12, extra{})
	read("2", "!g", "c")
	put("k", "!g", "3", 13, extra{Call: &call{}})
	if c := look("!g"); c.SeenBy == nil || c.SeenBy.ID != "b" || c.SeenBy.Count != 2 || len(c.SeenBy.People) != 2 || c.SeenBy.People[0].Name == "" || !strings.HasPrefix(c.SeenBy.People[0].Avatar, "mxc://local/") || c.OtherReadTS != 12 {
		t.Fatal("Lan xem, Minh trả lời, An chỉ gọi", c.SeenBy, c.OtherReadTS)
	}
	put("e", "!g", "100", 20, extra{})
	if c := look("!g"); c.SeenBy != nil {
		t.Fatal("tin mới thì tính lại", c.SeenBy)
	}
	put("x", "!d", "100", 10, extra{})
	put("y", "!d", "1", 11, extra{})
	if c := look("!d"); c.SeenBy != nil || c.OtherReadTS != 11 {
		t.Fatal("tin riêng: trả lời là đã xem", c.SeenBy, c.OtherReadTS)
	}
}

func TestSameMillisecond(t *testing.T) {
	db, err := openStore(filepath.Join(t.TempDir(), "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.db.Close()
	for _, id := range []string{"z", "a", "m", "b"} {
		_ = db.putMessage(&message{ID: id, Room: "!r", TS: 5, Kind: "text", Body: id})
	}
	order := func(list []*message) (s string) {
		for _, m := range list {
			s += m.ID
		}
		return
	}
	last, _ := db.messages("!r", 0, "", 2)
	older, _ := db.messages("!r", last[0].TS, last[0].ID, 10)
	if order(older)+order(last) != "zamb" {
		t.Fatal(order(older), order(last))
	}
}

func TestPruneKeepsAvatars(t *testing.T) {
	dir := t.TempDir()
	db, err := openStore(filepath.Join(dir, "x.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.db.Close()
	h := &hub{db: db, mediaDir: filepath.Join(dir, "media")}
	_ = os.Mkdir(h.mediaDir, 0o700)
	old := time.Now().Add(-60 * 24 * time.Hour)
	uris := []string{}
	for range 2 {
		uri, err := h.addFile(strings.NewReader("x"), "x", "image/png")
		if err != nil {
			t.Fatal(err)
		}
		_ = os.Chtimes(h.mediaPath(uri), old, old)
		uris = append(uris, uri)
	}
	_ = db.exec("INSERT INTO profiles (user,name,avatar) VALUES ('u','n',?)", uris[0])
	if err = h.pruneMedia(); err != nil {
		t.Fatal(err)
	}
	_, keptErr := os.Stat(h.mediaPath(uris[0]))
	_, goneErr := os.Stat(h.mediaPath(uris[1]))
	if keptErr != nil || !os.IsNotExist(goneErr) {
		t.Fatal(keptErr, goneErr)
	}
}

// Điện thoại đang có hộp thư của bản cũ, mở lên phải còn nguyên tin
func TestOldInbox(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	db, err := openStore(path)
	if err != nil {
		t.Fatal(err)
	}
	_ = db.putMessage(&message{ID: "a", Room: "!r", TS: 5, Kind: "text", Body: "cũ"})
	for _, column := range []string{"forwarded", "extra"} {
		if err = db.exec("ALTER TABLE messages DROP COLUMN " + column); err != nil {
			t.Fatal(err)
		}
	}
	_ = db.db.Close()
	for range 2 {
		if db, err = openStore(path); err != nil {
			t.Fatal(err)
		}
		m, err := db.message("a")
		if err != nil || m.Body != "cũ" || m.Forwarded {
			t.Fatal("mất tin cũ", m, err)
		}
		_ = db.db.Close()
	}
}
