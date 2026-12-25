package main

import (
	"context"
	"errors"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/provisionutil"

	"go.mau.fi/mautrix-meta/pkg/connector"
	"go.mau.fi/mautrix-meta/pkg/igconnector"
)

// Cùng một chương trình chạy cho Messenger, Instagram và WhatsApp, worker chọn bằng TELEHUB_PLATFORM.
type service struct {
	name string // tên hiện trong câu báo lỗi
	home string
	flow string // cách đăng nhập bằng cookie của thư viện
	// Đăng nhập kiểu liên kết thiết bị (WhatsApp) thay vì cookie
	linked bool
	setup  func() (bridgev2.NetworkConnector, error)
}

var (
	messengerService = service{name: "Facebook", home: "https://www.facebook.com/robots.txt", flow: connector.FlowIDFacebookCookies, setup: newMeta}
	instagramService = service{name: "Instagram", home: "https://www.instagram.com/robots.txt", flow: igconnector.FlowIDCookies, setup: newInstagram}

	current = messengerService
)

func pickService(platform string) error {
	switch platform {
	case "", "messenger":
		current = messengerService
	case "instagram":
		current = instagramService
	case "whatsapp":
		current = whatsappService
	default:
		return errors.New("không có nền tảng " + platform)
	}
	return nil
}

func newInstagram() (bridgev2.NetworkConnector, error) {
	conn := &igconnector.IGConnector{}
	if err := yaml.Unmarshal([]byte(igconnector.ExampleConfig), &conn.Config); err != nil {
		return nil, err
	}
	// Có proxy thì mọi thứ phải qua proxy, kể cả ảnh
	conn.Config.ProxyMedia, conn.Config.ProxyOther = true, true
	conn.Config.ThreadBackfill.BatchCount = 3
	conn.Config.ThreadBackfill.BatchDelay = 5 * time.Second
	return conn, nil
}

type person struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Username string `json:"username"`
	Avatar   string `json:"avatar"`
}

// Tìm người theo tên người dùng. Instagram chỉ mở chat được với người đã tìm thấy trước đó.
func (a *app) search(ctx context.Context, query string) (any, error) {
	query = strings.TrimPrefix(strings.TrimSpace(query), "@")
	if query == "" {
		return nil, errors.New("chưa nhập tên người cần tìm")
	}
	logins := a.br.GetAllCachedUserLogins()
	if len(logins) == 0 {
		return nil, bridgev2.ErrNotLoggedIn
	}
	if current.linked {
		return a.searchWhatsApp(ctx, logins[0], query)
	}
	res, err := provisionutil.SearchUsers(ctx, logins[0], query)
	if err != nil {
		return nil, err
	}
	list := []person{}
	for _, r := range res.Results {
		if string(r.ID) == self {
			continue
		}
		p := person{ID: string(r.ID), Name: r.Name, Avatar: string(r.AvatarURL)}
		for _, ident := range r.Identifiers {
			if name, ok := strings.CutPrefix(ident, "instagram:"); ok {
				p.Username = name
			}
		}
		list = append(list, p)
	}
	return list, nil
}
