package main

import (
	"context"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/rs/zerolog"
	"go.mau.fi/util/jsontime"
	waBinary "go.mau.fi/whatsmeow/binary"
	"go.mau.fi/whatsmeow/proto/waAdv"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"

	waconnector "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
)

// Đưa tin thẳng vào bộ xử lý thật của mautrix-whatsapp, không nối mạng.
func TestWhatsApp(t *testing.T) {
	if err := pickService("whatsapp"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { current, self = messengerService, ""; selfAlt.Store(nil) })
	dir, ctx := t.TempDir(), context.Background()
	log := zerolog.New(zerolog.NewTestWriter(t)).Level(zerolog.WarnLevel)
	db, err := openStore(filepath.Join(dir, "inbox.db"))
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := openSession(filepath.Join(dir, "session.db"))
	if err != nil {
		t.Fatal(err)
	}
	var lock sync.Mutex
	var pushes []*message
	h := &hub{db: db, mediaDir: dir, emit: func(v any) {
		lock.Lock()
		defer lock.Unlock()
		if m := v.(map[string]any); m["event"] == "message" {
			pushes = append(pushes, m["message"].(*message))
		}
	}}
	network, err := newWhatsApp()
	if err != nil {
		t.Fatal(err)
	}
	conn := network.(*waconnector.WhatsAppConnector)
	br := newBridge(session, log, h, conn, "")
	conn.SetUseDirectMedia()
	a := &app{hub: h, conn: conn}
	h.hasHistory = a.hasHistory
	a.phone = &phone{app: a}
	h.ringing = a.phone.rings
	watchNewClients(a.phone)
	t.Cleanup(func() { waconnector.OnNewClient = nil })
	if err = br.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { br.Stop(); session.Close(); db.db.Close() })

	own, ownLID := types.NewJID("84900000100", types.DefaultUserServer), types.NewJID("111111111111111", types.HiddenUserServer)
	lanPN, lanLID := types.NewJID("84900000200", types.DefaultUserServer), types.NewJID("222222222222222", types.HiddenUserServer)
	device := conn.DeviceStore.NewDevice()
	withDevice := own
	withDevice.Device = 5
	device.ID, device.LID, device.PushName = &withDevice, ownLID, "Shop"
	device.Account = &waAdv.ADVSignedDeviceIdentity{Details: []byte{1}, AccountSignature: make([]byte, 64), AccountSignatureKey: make([]byte, 32), DeviceSignature: make([]byte, 64)}
	if err = device.Save(ctx); err != nil {
		t.Fatal(err)
	}
	if err = device.LIDs.PutLIDMapping(ctx, lanLID, lanPN); err != nil {
		t.Fatal(err)
	}
	if err = device.LIDs.PutLIDMapping(ctx, ownLID, own); err != nil {
		t.Fatal(err)
	}
	// Thư viện tự ghi tên khách khi giải mã tin, trước bước mà bài thử này đưa tin vào
	for _, jid := range []types.JID{lanLID, lanPN} {
		if _, _, err = device.Contacts.PutPushName(ctx, jid, "Lan"); err != nil {
			t.Fatal(err)
		}
	}
	user, err := br.GetUserByMXID(ctx, meID)
	if err != nil {
		t.Fatal(err)
	}
	login, err := user.NewLogin(ctx, &database.UserLogin{ID: waid.MakeUserLoginID(own), Metadata: &waid.UserLoginMetadata{
		WADeviceID: 5, LoggedInAt: jsontime.UnixNow(), HistorySyncPortalsNeedCreating: true, WASAResynced: true,
	}}, nil)
	if err != nil {
		t.Fatal(err)
	}
	client := login.Client.(*waconnector.WhatsAppClient)
	self = own.User
	a.refreshSelf()
	if a.phone.dial == nil {
		t.Fatal("chưa gắn được máy gọi vào nick")
	}

	must := func(ok bool, what string, got ...any) {
		t.Helper()
		if !ok {
			t.Fatal("SAI:", what, got)
		}
		t.Log("đúng:", what)
	}
	dispatch := func(evt any) {
		t.Helper()
		//lint:ignore SA1019 chỉ dùng để thử
		client.Client.DangerousInternals().DispatchEvent(evt)
		time.Sleep(250 * time.Millisecond)
	}
	info := func(msgID string, mine bool) types.MessageInfo {
		m := types.MessageInfo{ID: msgID, PushName: "Lan", Timestamp: time.Now(), Type: "text"}
		m.Chat, m.Sender, m.SenderAlt, m.AddressingMode = lanLID, lanLID, lanPN, types.AddressingModeLID
		if mine {
			m.Sender, m.SenderAlt, m.RecipientAlt, m.IsFromMe, m.PushName = ownLID, own, lanPN, true, "Shop"
		}
		return m
	}
	say := func(msgID string, mine bool, msg *waE2E.Message) {
		t.Helper()
		dispatch(&events.Message{Info: info(msgID, mine), Message: msg, RawMessage: msg})
	}
	chatOne := func() *chat {
		t.Helper()
		list, err := db.chats(time.Now().UnixMilli())
		if err != nil || len(list) != 1 {
			t.Fatal("cần đúng 1 phòng", err, len(list))
		}
		return list[0]
	}
	last := func() *message { t.Helper(); return chatOne().Last }

	must(!a.hasHistory(), "vừa liên kết thì chưa có lịch sử")
	say("A1", false, &waE2E.Message{Conversation: proto.String("chào shop")})
	c := chatOne()
	must(c.DM && c.Unread == 1 && c.Last.Body == "chào shop" && !c.Last.Mine, "nhận tin riêng", c, c.Last)
	must(c.Name == "Lan" && c.Last.Name == "Lan", "tên khách", c.Name, c.Last.Name)
	must(len(pushes) == 1, "báo tin mới", len(pushes))
	first := c.Last.ID

	say("A2", true, &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("dạ chào chị"), ContextInfo: &waE2E.ContextInfo{
		StanzaID: proto.String("A1"), Participant: proto.String(lanLID.String()), QuotedMessage: &waE2E.Message{Conversation: proto.String("chào shop")}}}})
	must(last().Mine && last().ReplyTo == first && chatOne().Unread == 0 && len(pushes) == 1, "tin chủ nick gửi từ điện thoại", last(), chatOne().Unread)

	say("A3", false, &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String("tin chuyển"), ContextInfo: &waE2E.ContextInfo{IsForwarded: proto.Bool(true)}}})
	must(last().Body == "tin chuyển" && last().Forwarded, "tin chuyển tiếp", last())

	say("A4", false, &waE2E.Message{ImageMessage: &waE2E.ImageMessage{Mimetype: proto.String("image/jpeg"), Caption: proto.String("mẫu này còn không"),
		DirectPath: proto.String("/v/t62/anh"), MediaKey: make([]byte, 32), FileSHA256: make([]byte, 32), FileEncSHA256: make([]byte, 32), FileLength: proto.Uint64(1234), Width: proto.Uint32(80), Height: proto.Uint32(60)}})
	must(last().Kind == "image" && last().Body == "mẫu này còn không" && strings.HasPrefix(last().Media, directURI) && last().Width == 80, "ảnh kèm chữ", last())

	say("A5", false, &waE2E.Message{LocationMessage: &waE2E.LocationMessage{DegreesLatitude: proto.Float64(10.5), DegreesLongitude: proto.Float64(106.7), Name: proto.String("Chợ Bến Thành")}})
	must(strings.HasPrefix(last().Body, "Vị trí: Chợ Bến Thành\nhttps://maps.google.com/"), "vị trí", last().Body)

	say("A6", false, &waE2E.Message{ReactionMessage: &waE2E.ReactionMessage{Key: &waCommon.MessageKey{ID: proto.String("A2"), FromMe: proto.Bool(false), RemoteJID: proto.String(lanLID.String()), Participant: proto.String(ownLID.String())}, Text: proto.String("👍"), SenderTimestampMS: proto.Int64(time.Now().UnixMilli())}})
	list, err := db.messages(c.ID, 0, "", 50)
	must(err == nil && len(list) == 5 && len(list[1].Reactions) == 1 && list[1].Reactions[0].Name == "Lan" && !list[1].Reactions[0].Mine, "khách thả cảm xúc", len(list), list[1])

	say("A7", false, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: &waCommon.MessageKey{ID: proto.String("A3"), FromMe: proto.Bool(true), RemoteJID: proto.String(own.String())}}})
	list, _ = db.messages(c.ID, 0, "", 50)
	must(list[2].Deleted && list[2].Body == "", "khách thu hồi tin", list[2])

	before := len(pushes)
	dispatch(&events.UndecryptableMessage{Info: info("B1", false)})
	must(last().Kind == "notice" && strings.HasPrefix(last().Body, "Đang chờ tin nhắn này") && len(pushes) == before, "tin chưa giải mã được", last())
	count := len(mustList(t, db, c.ID))
	say("B1", false, &waE2E.Message{Conversation: proto.String("còn size M không")})
	must(last().Kind == "text" && last().Body == "còn size M không" && !last().Edited && len(mustList(t, db, c.ID)) == count, "giải mã xong thì thay bằng tin thật", last())
	must(len(pushes) == before+1 && pushes[before].Body == "còn size M không", "và mới báo khách nhắn", len(pushes)-before)

	say("B2", false, &waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_MESSAGE_EDIT.Enum(), Key: &waCommon.MessageKey{ID: proto.String("B1"), FromMe: proto.Bool(true), RemoteJID: proto.String(own.String())},
		EditedMessage: &waE2E.Message{Conversation: proto.String("còn size L không")}, TimestampMS: proto.Int64(time.Now().UnixMilli())}})
	must(last().Body == "còn size L không" && last().Edited, "khách sửa tin", last())

	quote, err := h.quoted("", "")
	must(err != nil && quote == nil, "trích dẫn tin không có thì báo lỗi")
	quote, err = (&intent{h, botID}).GetEvent(ctx, "", id.EventID(list[3].ID))
	must(err == nil && quote.Content.Parsed.(*event.MessageEventContent).Body == "mẫu này còn không", "nội dung trích dẫn", err)

	seen := func(where string) *presenceResult {
		t.Helper()
		r, err := a.getPresence(ctx, c.ID)
		if err != nil {
			t.Fatal(where, err)
		}
		return r
	}
	must(len(seen("mới mở").Online) == 0, "chưa biết ai đang hoạt động")
	dispatch(&events.Presence{From: lanPN})
	must(len(seen("lên mạng").Online) == 1 && seen("").Online[0] == c.ID && len(seen("").Seen) == 0, "khách lên mạng, WhatsApp báo bằng số điện thoại", seen(""))
	left := time.Now().Add(-7 * time.Minute).Truncate(time.Second)
	dispatch(&events.Presence{From: lanLID, Unavailable: true, LastSeen: left})
	must(len(seen("").Online) == 0 && seen("").Seen[c.ID] == left.UnixMilli() && seen("").LastSeen == left.UnixMilli(), "khách rời đi 7 phút trước", seen(""))
	dispatch(&events.Presence{From: lanLID, Unavailable: true})
	must(seen("").LastSeen == left.UnixMilli(), "khách ẩn giờ thì giữ giờ đã biết", seen(""))
	dispatch(&events.Presence{From: lanLID})
	dispatch(&events.Presence{From: lanLID, Unavailable: true})
	must(time.Now().UnixMilli()-seen("").LastSeen < 5000, "vừa thấy khách rời đi", seen(""))
	dispatch(&events.Disconnected{})
	must(len(seen("").Online) == 0 && len(seen("").Seen) == 0, "mất mạng thì không đoán nữa", seen(""))
	dispatch(&events.Presence{From: lanLID, Unavailable: true})
	must(len(seen("").Seen) == 0, "khách ẩn trạng thái thì không có giờ", seen(""))
	must(a.roomUser(c.ID) == "lid-"+lanLID.User, "biết cần theo dõi ai", a.roomUser(c.ID))
	inRoom, err := a.members(ctx, c.ID)
	must(err == nil && len(inRoom) == 1 && inRoom[0].Phone == "+"+lanPN.User, "người ẩn số vẫn ra số thật", inRoom, err)

	res, err := a.send(ctx, &params{Chat: c.ID, Text: "gửi khi mất mạng"})
	time.Sleep(300 * time.Millisecond)
	must(err == nil, "nhận lệnh gửi", err)
	m, err := db.message(res.(*message).ID)
	must(err == nil && m.Status == "failed" && m.Error != "", "chưa nối thì báo gửi lỗi", m)

	say("S1", false, &waE2E.Message{VideoMessage: &waE2E.VideoMessage{Mimetype: proto.String("video/mp4"), GifPlayback: proto.Bool(true),
		DirectPath: proto.String("/v/t62/gif"), MediaKey: make([]byte, 32), FileSHA256: make([]byte, 32), FileEncSHA256: make([]byte, 32), FileLength: proto.Uint64(99)}})
	must(last().Kind == "video" && last().GIF, "khách gửi GIF", last())
	soft := func(mime string, s sticker) (*event.MessageEventContent, event.Type, error) {
		content := &event.MessageEventContent{MsgType: event.MsgFile, Info: &event.FileInfo{MimeType: mime, Width: 300, Height: 200}}
		kind, err := a.asSticker(ctx, content, &s)
		return content, kind, err
	}
	out, kind, err := soft("image/webp", sticker{})
	must(err == nil && kind == event.EventSticker && out.MsgType == "" && out.Info.Width == 512 && out.Info.Height == 512 && out.Info.BridgedSticker == nil, "nhãn dán đã lưu", err, out.Info)
	out, _, err = soft("video/lottie+json", sticker{Network: "whatsapp", ID: "aGFzaA==", Pack: "https://wa.me/stickerpack/x"})
	must(err == nil && out.Info.BridgedSticker.PackURL == "https://wa.me/stickerpack/x", "nhãn dán động trong bộ", err)
	_, _, err = soft("video/lottie+json", sticker{Network: "whatsapp"})
	must(err != nil, "nhãn dán động không rõ bộ thì không gửi được")
	_, _, err = soft("image/png", sticker{})
	must(err != nil, "WhatsApp chỉ nhận webp")

	ringing := func(id string, group types.JID, video bool) types.BasicCallMeta {
		meta := types.BasicCallMeta{From: lanLID, Timestamp: time.Now(), CallCreator: lanLID, CallCreatorAlt: lanPN, CallID: id, GroupJID: group}
		offer := &waBinary.Node{Tag: "offer"}
		if video {
			offer.Content = []waBinary.Node{{Tag: "audio"}, {Tag: "video"}}
		}
		dispatch(&events.CallOffer{BasicCallMeta: meta, Data: offer})
		return meta
	}
	before = len(pushes)
	rang := ringing("C1", types.EmptyJID, true)
	must(last().Call != nil && last().Call.Video && last().Call.Ring && last().Body == "📹 Cuộc gọi video đến" && !last().Mine, "khách đang gọi video", last(), last().Call)
	must(len(pushes) == before+1 && pushes[before].Body == "📹 Cuộc gọi video đến", "báo có cuộc gọi", len(pushes)-before)
	count = len(mustList(t, db, c.ID))
	rang.Timestamp = time.Now()
	dispatch(&events.CallTerminate{BasicCallMeta: rang, Reason: "timeout"})
	must(*last().Call == (call{Video: true, Result: callMissed}) && len(mustList(t, db, c.ID)) == count && len(pushes) == before+1, "không ai nghe thì thành cuộc gọi nhỡ, không thêm dòng", last(), last().Call)
	unread := chatOne().Unread
	ringing("C2", types.EmptyJID, false)
	must(chatOne().Unread == unread+1, "đang gọi thì tính chưa đọc", chatOne().Unread, unread)
	say("C3", false, &waE2E.Message{CallLogMesssage: &waE2E.CallLogMessage{CallOutcome: waE2E.CallLogMessage_CONNECTED.Enum(), DurationSecs: proto.Int64(65)}})
	must(*last().Call == (call{Result: callAnswered, Seconds: 65}) && len(mustList(t, db, c.ID)) == count+1 && chatOne().Unread == unread, "đã nghe thì có thời gian nói chuyện, không tính chưa đọc", last(), last().Call)
	say("C4", true, &waE2E.Message{CallLogMesssage: &waE2E.CallLogMessage{IsVideo: proto.Bool(true), CallOutcome: waE2E.CallLogMessage_MISSED.Enum()}})
	must(last().Mine && last().Body == "📹 Cuộc gọi video đi, không trả lời", "chủ nick gọi mà khách không nghe", last(), last().Call)

	meta := login.Metadata.(*waid.UserLoginMetadata)
	meta.LoggedInAt = jsontime.U(time.Now().Add(-time.Hour))
	must(a.hasHistory(), "lâu không có lịch sử thì coi như không có tin cũ")
	profile := h.profile()
	must(profile == nil || profile.(map[string]string)["uid"] == "lid-"+ownLID.User, "mã của chính nick", profile)
}

func mustList(t *testing.T, db *store, room string) []*message {
	t.Helper()
	list, err := db.messages(room, 0, "", 100)
	if err != nil {
		t.Fatal(err)
	}
	return list
}

func TestWhatsAppKinds(t *testing.T) {
	for _, c := range []struct {
		kind event.MessageType
		mime string
		text bool
		want event.MessageType
	}{
		{event.MsgImage, "image/png", true, event.MsgImage}, {event.MsgImage, "image/heic", false, event.MsgFile},
		{event.MsgVideo, "video/mp4", false, event.MsgVideo}, {event.MsgVideo, "video/webm", false, event.MsgFile},
		{event.MsgAudio, "audio/mpeg", false, event.MsgAudio}, {event.MsgAudio, "audio/mpeg", true, event.MsgFile},
		{event.MsgAudio, "audio/webm", false, event.MsgFile}, {event.MsgFile, "application/pdf", true, event.MsgFile},
	} {
		if got := whatsappKind(c.kind, c.mime, c.text); got != c.want {
			t.Error(c, got)
		}
	}
	current = whatsappService
	defer func() { current = messengerService }()
	for user, want := range map[string]bool{"+84901234567": true, "lid-123": true, "abc": false, "": false, "lid-1a": false, "12": false} {
		if validUser(user) != want {
			t.Error("người nhận", user)
		}
	}
	if !isChannel("!12@newsletter.:telehub") || isChannel("!12@lid.:telehub") {
		t.Error("nhận nhầm kênh")
	}
}

var _ bridgev2.LoginProcessDisplayAndWait = (*fakeLink)(nil)
