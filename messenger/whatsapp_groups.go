package main

import (
	"context"
	"errors"
	"time"

	"go.mau.fi/whatsmeow/types"
	"maunium.net/go/mautrix/bridgev2"
	"maunium.net/go/mautrix/bridgev2/networkid"
	"maunium.net/go/mautrix/bridgev2/simplevent"

	waconnector "go.mau.fi/mautrix-whatsapp/pkg/connector"
	"go.mau.fi/mautrix-whatsapp/pkg/waid"
)

// Chờ phòng của nhóm được tạo sau khi vào nhóm
const groupWait = 20 * time.Second

type groupInvite struct {
	Name     string `json:"name"`
	About    string `json:"about"`
	Members  int    `json:"members"`
	Approval bool   `json:"approval"` // phải chờ trưởng nhóm duyệt
}

// Nhóm trong link chat.whatsapp.com. Đã ở trong nhóm thì mở luôn, chưa thì trả về thông tin nhóm.
// Chỉ vào nhóm khi join = true.
func (a *app) groupLink(ctx context.Context, code string, join bool) (any, error) {
	client := a.whatsapp()
	if client == nil || client.Client == nil {
		return nil, bridgev2.ErrNotLoggedIn
	}
	info, err := client.Client.GetGroupInfoFromLink(ctx, code)
	if err != nil {
		return nil, err
	}
	// Chỉ người trong nhóm mới đọc được thông tin nhóm theo cách này
	_, err = client.Client.GetGroupInfo(ctx, info.JID)
	inside := err == nil
	if !inside && !join {
		invite := groupInvite{Name: info.Name, About: info.Topic, Members: info.ParticipantCount, Approval: info.IsJoinApprovalRequired}
		if invite.Members == 0 {
			invite.Members = len(info.Participants)
		}
		return map[string]any{"invite": invite}, nil
	}
	if !inside {
		if _, err = client.Client.JoinGroupWithLink(ctx, code); err != nil {
			return nil, err
		}
		if info.IsJoinApprovalRequired {
			return map[string]any{"waiting": true, "name": info.Name}, nil
		}
	}
	chat, err := a.groupRoom(ctx, client, info.JID)
	if err != nil {
		return nil, err
	}
	return map[string]any{"chat": chat, "name": info.Name}, nil
}

// Phòng của một nhóm, chưa có thì tạo
func (a *app) groupRoom(ctx context.Context, client *waconnector.WhatsAppClient, jid types.JID) (string, error) {
	key := networkid.PortalKey{ID: waid.MakePortalID(jid)}
	room := func() string {
		portal, err := a.br.GetExistingPortalByKey(ctx, key)
		if err != nil || portal == nil {
			return ""
		}
		return string(portal.MXID)
	}
	if chat := room(); chat != "" {
		return chat, nil
	}
	client.UserLogin.QueueRemoteEvent(&simplevent.ChatResync{
		EventMeta: simplevent.EventMeta{Type: bridgev2.RemoteEventChatResync, PortalKey: key, CreatePortal: true},
	})
	for until := time.Now().Add(groupWait); time.Now().Before(until); {
		select {
		case <-ctx.Done():
			return "", ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
		if chat := room(); chat != "" {
			return chat, nil
		}
	}
	return "", errors.New("GROUP_NOT_READY")
}
