package main

import (
	"database/sql"
	"errors"
	"strings"
)

// Nhóm: những ai đã xem tin cuối mình gửi.
type seenBy struct {
	ID     string   `json:"id"`
	Count  int      `json:"count"`
	People []viewer `json:"people"`
}

type viewer struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Avatar string `json:"avatar"`
}

const maxViewers = 8

// Ai nhắn sau tin của mình thì chắc chắn đã đọc tin đó, kể cả khi nền tảng không báo "đã xem".
// Gọi tới thì chưa chắc, nên không tính.
const isReply = `o.mine=0 AND o.kind<>'notice' AND o.extra NOT LIKE '%"call"%'`

func (s *store) markSeen(room, user string, ts int64) error {
	return s.exec(`INSERT INTO seen (room,user,ts) VALUES (?,?,?) ON CONFLICT (room,user) DO UPDATE SET ts=MAX(ts,excluded.ts)`, room, user, ts)
}

func (s *store) seenBy(room string) (*seenBy, error) {
	res := &seenBy{People: []viewer{}}
	var ts int64
	err := s.db.QueryRow(`SELECT id, ts FROM messages WHERE room=? AND mine=1 AND deleted=0 AND kind<>'notice'
		AND status NOT IN ('sending','failed') AND extra NOT LIKE '%"call"%' ORDER BY ts DESC, rowid DESC LIMIT 1`, room).Scan(&res.ID, &ts)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`SELECT v.user, COALESCE(p.name,''), COALESCE(p.avatar,'') FROM (
			SELECT user FROM seen WHERE room=? AND ts>=?
			UNION SELECT o.sender FROM messages o WHERE o.room=? AND o.ts>? AND `+isReply+`
		) v LEFT JOIN profiles p ON p.user=v.user ORDER BY COALESCE(p.name,'')=''`, room, ts, room, ts)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var v viewer
		if err = rows.Scan(&v.ID, &v.Name, &v.Avatar); err != nil {
			return nil, err
		}
		if isMe(v.ID) || !strings.HasPrefix(v.ID, ghostPrefix) {
			continue
		}
		res.Count++
		if len(res.People) < maxViewers {
			res.People = append(res.People, v)
		}
	}
	if err = rows.Err(); err != nil || res.Count == 0 {
		return nil, err
	}
	return res, nil
}
