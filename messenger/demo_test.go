package main

import (
	"cmp"
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"go.mau.fi/util/l10n"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	"go.mau.fi/mautrix-meta/pkg/messagix/loginerrors"
	"go.mau.fi/mautrix-meta/pkg/messagix/securehistory"
	"go.mau.fi/mautrix-meta/pkg/metaid"
)

// Biên dịch bằng "go test -c" rồi chạy không kèm tham số thì thành bản giả lập cho worker và web dùng thử.
func TestMain(m *testing.M) {
	if len(os.Args) == 1 {
		if err := pickService(os.Getenv("TELEHUB_PLATFORM")); err != nil {
			panic(err)
		}
		if err := run(&fakeFB{}); err != nil {
			fmt.Fprintln(os.Stderr, "Lỗi:", err)
			os.Exit(1)
		}
		return
	}
	os.Exit(m.Run())
}

// PIN đúng là 246810. Cookie xs=het-han (Instagram: sessionid=het-han) thì báo hết phiên.
type fakeLogin struct {
	fb   *fakeFB
	user *bridgev2.User
	done *bridgev2.LoginStep
	left int
}

func (l *fakeLogin) Start(context.Context) (*bridgev2.LoginStep, error) { return nil, nil }
func (l *fakeLogin) Cancel()                                            {}
func (l *fakeLogin) SubmitCookies(ctx context.Context, c map[string]string) (*bridgev2.LoginStep, error) {
	if c["xs"] == "het-han" || c["sessionid"] == "het-han" {
		return nil, loginerrors.TokenInvalidated
	}
	ul, err := l.user.NewLogin(ctx, &database.UserLogin{ID: "100", Metadata: &metaid.UserLoginMetadata{}}, nil)
	if err != nil {
		return nil, err
	}
	if current.name == instagramService.name {
		ul.RemoteProfile.Name, ul.RemoteProfile.Username, ul.RemoteProfile.Avatar = "Shop Thử", "shop.thu", directURI+"YW5o"
	}
	l.done = &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: ul.ID, UserLogin: ul}}
	go func() {
		ul.Client.Connect(context.Background())
		demoTalk(ul)
	}()
	if current.name == instagramService.name { // Instagram không có mã PIN
		return l.done, nil
	}
	return &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "fi.mau.meta.history_restore"}, nil
}

func (l *fakeLogin) SubmitUserInput(_ context.Context, in map[string]string) (*bridgev2.LoginStep, error) {
	step := &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeUserInput, StepID: "fi.mau.meta.history_pin"}
	pin, ok := in["pin"]
	if !ok {
		return step, nil
	}
	if pin == "246810" {
		l.done.CompleteParams.UserLogin.Metadata.(*metaid.UserLoginMetadata).HistoryDevice = &securehistory.Device{}
		return l.done, nil
	}
	if l.left--; l.left == 0 {
		return nil, loginerrors.HistoryPINLimit
	}
	step.Instructions = l10n.Message{Text: "Couldn't verify your PIN.", Params: l10n.Params{"attempts": int64(l.left)}}
	return step, nil
}

// Liên kết giả: mã QR đổi một lần rồi như có người quét. Số điện thoại quyết định kết quả:
// ...01 hết giờ, ...02 đòi khóa truy cập, còn lại là xong với đúng số đó.
type fakeLink struct {
	fakeLogin
	phone  bool
	number string
	turn   int
	accept func(string) bool
}

func linkView(kind bridgev2.LoginDisplayType, data string) *bridgev2.LoginStep {
	return &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeDisplayAndWait, DisplayAndWaitParams: &bridgev2.LoginDisplayAndWaitParams{Type: kind, Data: data}}
}

func (l *fakeLink) onPair(accept func(string) bool) { l.accept = accept }
func (l *fakeLink) Start(context.Context) (*bridgev2.LoginStep, error) {
	l.number = cmp.Or(os.Getenv("DEMO_NUMBER"), "84900000100")
	return linkView(bridgev2.LoginDisplayTypeQR, "https://wa.me/settings/linked_devices#2@demo-1"), nil
}
func (l *fakeLink) SubmitUserInput(_ context.Context, in map[string]string) (*bridgev2.LoginStep, error) {
	l.number = strings.TrimPrefix(in["phone_number"], "+")
	return linkView(bridgev2.LoginDisplayTypeCode, "ABCD-1234"), nil
}
func (l *fakeLink) Wait(ctx context.Context) (*bridgev2.LoginStep, error) {
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(2500 * time.Millisecond):
	}
	l.turn++
	if !l.phone && l.turn == 1 {
		return linkView(bridgev2.LoginDisplayTypeQR, "https://wa.me/settings/linked_devices#2@demo-2"), nil
	}
	if strings.HasSuffix(l.number, "01") {
		return nil, bridgev2.ErrLoginTimedOut
	} else if strings.HasSuffix(l.number, "02") {
		return &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeWebAuthn}, nil
	} else if !l.accept(l.number) {
		return nil, bridgev2.ErrLoginDisconnected
	}
	ul, err := l.user.NewLogin(ctx, &database.UserLogin{ID: networkid.UserLoginID(l.number), Metadata: &metaid.UserLoginMetadata{HistoryDevice: &securehistory.Device{}}}, nil)
	if err != nil {
		return nil, err
	}
	ul.RemoteProfile.Name, ul.RemoteProfile.Phone, ul.RemoteProfile.Avatar = "Shop Thử", "+"+l.number, directURI+"YW5o"
	go func() {
		ul.Client.Connect(context.Background())
		demoTalk(ul)
	}()
	return &bridgev2.LoginStep{Type: bridgev2.LoginStepTypeComplete, CompleteParams: &bridgev2.LoginCompleteParams{UserLoginID: ul.ID, UserLogin: ul}}, nil
}

func demoTalk(ul *bridgev2.UserLogin) {
	for i, line := range []string{"chào anh, bên mình còn hàng không ạ?", "xem giúp em https://example.com/san-pham?id=1.", "<b>không phải html</b> 😀"} {
		time.Sleep(400 * time.Millisecond)
		ul.QueueRemoteEvent(&simplevent.PreConvertedMessage{EventMeta: demoMeta("200", lan), ID: networkid.MessageID(fmt.Sprint("d", i)), Data: text(line)})
	}
	img := text("")
	img.Parts[0].Content.MsgType, img.Parts[0].Content.Body, img.Parts[0].Content.URL = "m.image", "anh.png", directURI+"YW5o"
	ul.QueueRemoteEvent(&simplevent.PreConvertedMessage{EventMeta: demoMeta("200", lan), ID: "d9", Data: img})
	ul.QueueRemoteEvent(&simplevent.PreConvertedMessage{EventMeta: demoMeta("300", bridgev2.EventSender{Sender: "300"}), ID: "e1", Data: text(strings.Repeat("tin dài ", 60))})
}

func demoMeta(chat networkid.PortalID, from bridgev2.EventSender) simplevent.EventMeta {
	m := meta(bridgev2.RemoteEventMessage, from)
	m.PortalKey.ID = chat
	return m
}
