package main

import (
	"context"
	"html"
	"slices"
	"strings"
	"unicode/utf16"

	"go.mau.fi/mautrix-meta/pkg/metaid"
	"maunium.net/go/mautrix/event"
	"maunium.net/go/mautrix/id"
)

// Người trong nhóm: ảnh ghép cho nhóm chưa đặt ảnh, và tag tên khi nhắn.

const maxFaces = 2

// Nhóm chưa đặt ảnh thì Facebook không trả ảnh nào, app của họ tự ghép ảnh vài thành viên
func (s *store) faces(room string) ([]string, error) {
	rows, err := s.db.Query(`SELECT p.user, p.avatar FROM members m JOIN profiles p ON p.user=m.user
		WHERE m.room=? AND p.avatar<>'' ORDER BY m.rowid LIMIT 4`, room)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []string
	for rows.Next() {
		var user, avatar string
		if err = rows.Scan(&user, &avatar); err != nil {
			return nil, err
		}
		if !isMe(user) && len(list) < maxFaces {
			list = append(list, avatar)
		}
	}
	return list, rows.Err()
}

// Tên và ảnh đã biết của một người, chưa biết thì để trống
func (s *store) profile(user string) (name, avatar string) {
	_ = s.db.QueryRow(`SELECT name, avatar FROM profiles WHERE user=?`, user).Scan(&name, &avatar)
	return name, avatar
}

type member struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
	// Ba ô dưới chỉ có khi nền tảng cho biết
	Username string `json:"username,omitempty"`
	Phone    string `json:"phone,omitempty"`
	// Mã Instagram thật, khác mã dùng để nhắn tin
	UID string `json:"uid,omitempty"`
}

// Người tag được. Chưa tải được danh sách thành viên thì lấy những người đã nhắn trong nhóm.
func (s *store) members(room string) ([]member, error) {
	for _, from := range []string{`SELECT user FROM members WHERE room=?`, `SELECT sender FROM messages WHERE room=? AND mine=0`} {
		list, err := s.people(from, room)
		if err != nil || len(list) > 0 {
			return list, err
		}
	}
	return []member{}, nil
}

const maxDetails = 1000 // tra bảng cục bộ nhanh, nhóm quá đông thì bỏ qua để không chậm

// Kèm tên người dùng của Instagram và số điện thoại của WhatsApp
func (a *app) members(ctx context.Context, room string) ([]member, error) {
	list, err := a.db.members(room)
	if err != nil || len(list) > maxDetails {
		return list, err
	}
	for i := range list {
		user, ok := a.ParseGhostMXID(id.UserID(list[i].ID))
		if !ok {
			continue
		}
		if client := a.whatsapp(); client != nil {
			list[i].Phone = phoneOf(ctx, client, user)
			continue
		}
		ghost, err := a.br.GetExistingGhostByID(ctx, user)
		if err != nil || ghost == nil {
			continue
		}
		if meta, ok := ghost.Metadata.(*metaid.GhostMetadata); ok {
			list[i].Username, list[i].UID = meta.Username, meta.IGID
		}
	}
	return list, nil
}

func (s *store) people(from, room string) ([]member, error) {
	rows, err := s.db.Query(`SELECT user, name, avatar FROM profiles WHERE name<>'' AND user IN (`+from+`) ORDER BY name`, room)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []member{}
	for rows.Next() {
		var m member
		if err = rows.Scan(&m.ID, &m.Name, &m.Avatar); err != nil {
			return nil, err
		}
		if !isMe(m.ID) && strings.HasPrefix(m.ID, ghostPrefix) {
			list = append(list, m)
		}
	}
	return list, rows.Err()
}

// Một chỗ tag trong tin sắp gửi. Vị trí tính theo cách đếm chữ của trình duyệt (UTF-16).
type mention struct {
	ID     string `json:"id"`
	Offset int    `json:"offset"`
	Length int    `json:"length"`
}

// Đổi các chỗ "@Tên" thành liên kết tới người đó, thư viện sẽ gửi thành tag thật.
// Chỗ nào không khớp hoặc không phải người trong nhóm thì để nguyên chữ.
func addMentions(c *event.MessageEventContent, marks []mention, people []member) {
	text := utf16.Encode([]rune(c.Body))
	marks = slices.Clone(marks)
	slices.SortFunc(marks, func(a, b mention) int { return a.Offset - b.Offset })
	var out strings.Builder
	var users []id.UserID
	at := 0
	for _, m := range marks {
		if m.Offset < at || m.Length < 2 || m.Length > len(text)-m.Offset || text[m.Offset] != '@' ||
			!slices.ContainsFunc(people, func(p member) bool { return p.ID == m.ID }) {
			continue
		}
		name := string(utf16.Decode(text[m.Offset+1 : m.Offset+m.Length]))
		out.WriteString(event.TextToHTML(string(utf16.Decode(text[at:m.Offset]))))
		out.WriteString(`<a href="` + html.EscapeString(id.UserID(m.ID).URI().MatrixToURL()) + `">` + html.EscapeString(name) + `</a>`)
		users = append(users, id.UserID(m.ID))
		at = m.Offset + m.Length
	}
	if len(users) == 0 {
		return
	}
	out.WriteString(event.TextToHTML(string(utf16.Decode(text[at:]))))
	c.Format, c.FormattedBody = event.FormatHTML, out.String()
	c.Mentions = &event.Mentions{UserIDs: users}
}
