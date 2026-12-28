package main

import (
	"context"
	"errors"
	"time"

	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/database"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

const renameTimeout = 40 * time.Second

// Đổi tên nhóm cho mọi người trong nhóm. Gọi thẳng, không qua hàng đợi sự kiện, để biết nền tảng có cho đổi không.
func (a *app) rename(ctx context.Context, chat, name string) error {
	if name == "" {
		return errors.New("thiếu tên mới")
	}
	logins := a.br.GetAllCachedUserLogins()
	if len(logins) == 0 {
		return bridgev2.ErrNotLoggedIn
	}
	portal, err := a.br.GetPortalByMXID(ctx, id.RoomID(chat))
	if err != nil {
		return err
	}
	if portal == nil {
		return errors.New("không tìm thấy cuộc trò chuyện")
	}
	client, ok := logins[0].Client.(bridgev2.RoomNameHandlingNetworkAPI)
	if !ok || portal.RoomType == database.RoomTypeDM {
		return errors.New("chỉ đổi được tên nhóm")
	}
	ctx, cancel := context.WithTimeout(ctx, renameTimeout)
	defer cancel()
	_, err = client.HandleMatrixRoomName(ctx, &bridgev2.MatrixRoomName{
		MatrixEventBase: bridgev2.MatrixEventBase[*event.RoomNameEventContent]{
			Portal: portal, Content: &event.RoomNameEventContent{Name: name},
		},
	})
	if err != nil {
		return err
	}
	if err = a.db.exec(`UPDATE rooms SET name=? WHERE id=?`, name, chat); err != nil {
		return err
	}
	a.changed(id.RoomID(chat))
	return nil
}
