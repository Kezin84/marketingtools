package main

import (
	"cmp"
	"context"
	"errors"
	"slices"
	"strings"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/provisionutil"
	"maunium.net/go/mautrix/event"
)

// Nhãn dán lấy từ kho của nền tảng: gửi kèm các mã này thì bên kia thấy đúng là nhãn dán, bấm vào ra cả bộ.
type sticker struct {
	Network string `json:"network"`
	ID      string `json:"id"`
	Pack    string `json:"pack"`
	Emoji   string `json:"emoji,omitempty"`
}

type stickerPack struct {
	URL    string `json:"url"`
	Title  string `json:"title"`
	Avatar string `json:"avatar,omitempty"`
}

type packItem struct {
	sticker
	Label  string `json:"label"`
	Media  string `json:"media"`
	Mime   string `json:"mime"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
}

func extraOf(kind string, info *event.FileInfo) (e extra) {
	switch kind {
	case "sticker":
		if b := info.BridgedSticker; b != nil {
			e.Sticker = &sticker{Network: b.Network, ID: b.ID, Pack: b.PackURL, Emoji: b.Emoji}
		}
	case "image", "video":
		e.GIF = info.MauGIF || info.MimeType == "image/gif"
	}
	return
}

func (a *app) anyLogin() (*bridgev2.UserLogin, error) {
	logins := a.br.GetAllCachedUserLogins()
	if len(logins) == 0 {
		return nil, bridgev2.ErrNotLoggedIn
	}
	return logins[0], nil
}

func toPack(meta *event.ImagePackMetadata) stickerPack {
	p := stickerPack{Title: meta.DisplayName, Avatar: string(meta.AvatarURL)}
	if meta.BridgedPack != nil {
		p.URL = meta.BridgedPack.URL
	}
	return p
}

// Các bộ đang có trong khay của nick. WhatsApp không cho đọc khay nên luôn rỗng.
func (a *app) stickerPacks(ctx context.Context) ([]stickerPack, error) {
	login, err := a.anyLogin()
	if err != nil {
		return nil, err
	}
	metas, err := provisionutil.ListImagePacks(ctx, login)
	if err != nil {
		return nil, err
	}
	list := []stickerPack{}
	for _, meta := range metas {
		if p := toPack(meta); p.URL != "" {
			list = append(list, p)
		}
	}
	return list, nil
}

func (a *app) stickerPack(ctx context.Context, url string) (any, error) {
	login, err := a.anyLogin()
	if err != nil {
		return nil, err
	}
	res, err := provisionutil.PreviewImagePack(ctx, login, url)
	if err != nil {
		return nil, err
	}
	content, ok := res.Parsed.(*event.ImagePackEventContent)
	if !ok {
		return nil, errors.New("không đọc được bộ nhãn dán này")
	}
	keys := make([]string, 0, len(content.Images))
	for key := range content.Images {
		keys = append(keys, key)
	}
	// Mã dài hơn là mới hơn, để thứ tự lần nào mở cũng như nhau
	slices.SortFunc(keys, func(x, y string) int {
		return cmp.Or(cmp.Compare(len(x), len(y)), strings.Compare(x, y))
	})
	items := make([]packItem, 0, len(keys))
	for _, key := range keys {
		img := content.Images[key]
		if img.Info == nil || img.Info.BridgedSticker == nil {
			continue
		}
		b := img.Info.BridgedSticker
		items = append(items, packItem{
			sticker: sticker{Network: b.Network, ID: b.ID, Pack: b.PackURL, Emoji: b.Emoji},
			Label:   img.Body, Media: string(img.URL), Mime: img.Info.MimeType, Width: img.Info.Width, Height: img.Info.Height,
		})
	}
	return map[string]any{"pack": toPack(&content.Metadata), "items": items}, nil
}

const whatsappStickerSize = 512

// Đổi tin ảnh đang soạn thành nhãn dán. Loại ảnh nền tảng không nhận làm nhãn dán thì vẫn gửi như ảnh.
func (a *app) asSticker(ctx context.Context, content *event.MessageEventContent, s *sticker) (event.Type, error) {
	info := content.Info
	if current.linked {
		if info.MimeType != "image/webp" && info.MimeType != "video/lottie+json" {
			return event.EventMessage, errors.New("WhatsApp không nhận loại nhãn dán này")
		} else if info.MimeType != "image/webp" && (s.ID == "" || s.Pack == "") {
			return event.EventMessage, errors.New("nhãn dán động này chỉ gửi được khi chọn từ trong bộ của nó")
		}
		// Thư viện muốn ảnh vuông, không thì nó tự vẽ lại, mà bản trên điện thoại không vẽ lại được
		info.Width, info.Height = whatsappStickerSize, whatsappStickerSize
	} else if info.MimeType != "image/webp" && info.MimeType != "image/png" {
		return event.EventMessage, nil
	}
	mark := &event.BridgedSticker{Network: s.Network, ID: s.ID, PackURL: s.Pack, Emoji: s.Emoji}
	if s.Network == "facebook" && s.ID != "" {
		mark.PackURL = a.trayPack(ctx, s.Pack)
	}
	if mark.Network != "" {
		info.BridgedSticker = mark
	}
	content.MsgType = ""
	return event.EventSticker, nil
}

// Thư viện chỉ gửi đúng dạng nhãn dán khi bộ của nó có trong khay của nick, còn Messenger thì nhận cả nhãn dán
// tìm được bằng chữ. Bộ không có trong khay thì mượn tên một bộ đang có.
func (a *app) trayPack(ctx context.Context, pack string) string {
	packs, err := a.stickerPacks(ctx)
	if err != nil || len(packs) == 0 || slices.ContainsFunc(packs, func(p stickerPack) bool { return p.URL == pack }) {
		return pack
	}
	return packs[0].URL
}
