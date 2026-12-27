package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

// Hộp thư của một nick: phòng chat, tin nhắn, cảm xúc và tên người. Web chỉ đọc từ đây.
type store struct{ db *sql.DB }

const schema = `
CREATE TABLE IF NOT EXISTS rooms (
	id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '',
	dm INTEGER NOT NULL DEFAULT 0, space INTEGER NOT NULL DEFAULT 0,
	read_ts INTEGER NOT NULL DEFAULT 0, other_read_ts INTEGER NOT NULL DEFAULT 0,
	muted_until INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
	id TEXT PRIMARY KEY, room TEXT NOT NULL, ts INTEGER NOT NULL, sender TEXT NOT NULL,
	mine INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
	media TEXT NOT NULL DEFAULT '', mime TEXT NOT NULL DEFAULT '', filename TEXT NOT NULL DEFAULT '',
	size INTEGER NOT NULL DEFAULT 0, width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0,
	reply_to TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '',
	edited INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0, forwarded INTEGER NOT NULL DEFAULT 0,
	extra TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS messages_room_ts ON messages (room, ts);
CREATE TABLE IF NOT EXISTS reactions (
	id TEXT PRIMARY KEY, room TEXT NOT NULL, target TEXT NOT NULL, sender TEXT NOT NULL, emoji TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS reactions_target ON reactions (target);
CREATE TABLE IF NOT EXISTS seen (room TEXT NOT NULL, user TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (room, user));
CREATE TABLE IF NOT EXISTS members (room TEXT NOT NULL, user TEXT NOT NULL, PRIMARY KEY (room, user));
CREATE TABLE IF NOT EXISTS profiles (user TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS files (uri TEXT PRIMARY KEY, path TEXT NOT NULL, mime TEXT NOT NULL, name TEXT NOT NULL);
`

// Phần phụ của tin, cất chung một cột
type extra struct {
	Sticker *sticker `json:"sticker,omitempty"`
	GIF     bool     `json:"gif,omitempty"`
	Call    *call    `json:"call,omitempty"`
}

func (e extra) text() string {
	if e.Sticker == nil && !e.GIF && e.Call == nil {
		return ""
	}
	data, _ := json.Marshal(e)
	return string(data)
}

type message struct {
	ID        string     `json:"id"`
	Room      string     `json:"-"`
	TS        int64      `json:"ts"`
	Sender    string     `json:"sender"`
	Name      string     `json:"senderName"`
	Avatar    string     `json:"senderAvatar,omitempty"`
	Mine      bool       `json:"mine"`
	Kind      string     `json:"kind"`
	Body      string     `json:"text"`
	Media     string     `json:"media,omitempty"`
	Mime      string     `json:"mime,omitempty"`
	FileName  string     `json:"fileName,omitempty"`
	Size      int        `json:"size,omitempty"`
	Width     int        `json:"width,omitempty"`
	Height    int        `json:"height,omitempty"`
	ReplyTo   string     `json:"replyTo,omitempty"`
	Status    string     `json:"status,omitempty"`
	Error     string     `json:"error,omitempty"`
	Edited    bool       `json:"edited,omitempty"`
	Deleted   bool       `json:"deleted,omitempty"`
	Forwarded bool       `json:"forwarded,omitempty"`
	Reactions []reaction `json:"reactions,omitempty"`

	extra
}

type reaction struct {
	Emoji string `json:"emoji"`
	Name  string `json:"name"`
	Mine  bool   `json:"mine"`
}

type chat struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	Avatar      string   `json:"avatar"`
	Faces       []string `json:"faces,omitempty"` // nhóm: ảnh vài thành viên
	DM          bool     `json:"dm"`
	Muted       bool     `json:"muted"`
	Unread      int      `json:"unread"`
	OtherReadTS int64    `json:"otherReadTs"`
	SeenBy      *seenBy  `json:"seenBy,omitempty"` // nhóm: ai đã xem tin cuối mình gửi
	Last        *message `json:"last"`
}

func openStore(path string) (*store, error) {
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)&_pragma=synchronous(NORMAL)")
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if _, err = db.Exec(schema); err != nil {
		return nil, err
	}
	// Hộp thư của bản cũ chưa có các cột này
	for name, kind := range map[string]string{"forwarded": "INTEGER NOT NULL DEFAULT 0", "extra": "TEXT NOT NULL DEFAULT ''"} {
		if _, err = db.Exec(`SELECT ` + name + ` FROM messages LIMIT 0`); err != nil {
			if _, err = db.Exec(`ALTER TABLE messages ADD COLUMN ` + name + ` ` + kind); err != nil {
				return nil, err
			}
		}
	}
	// Tin đang gửi dở khi tắt máy: không biết đã tới Facebook chưa, không tự gửi lại
	_, err = db.Exec(`UPDATE messages SET status='failed', error='Worker tắt giữa chừng, chưa rõ tin đã gửi hay chưa' WHERE status='sending'`)
	return &store{db}, err
}

func (s *store) exec(query string, args ...any) error {
	_, err := s.db.Exec(query, args...)
	return err
}

// Đọc hết một cột chữ
func (s *store) strings(query string, args ...any) ([]string, error) {
	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []string
	for rows.Next() {
		var v string
		if err = rows.Scan(&v); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, rows.Err()
}

func (s *store) putMessage(m *message) error {
	return s.exec(`INSERT INTO messages (id,room,ts,sender,mine,kind,body,media,mime,filename,size,width,height,reply_to,status,forwarded,extra)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING`,
		m.ID, m.Room, m.TS, m.Sender, m.Mine, m.Kind, m.Body, m.Media, m.Mime, m.FileName, m.Size, m.Width, m.Height, m.ReplyTo, m.Status, m.Forwarded, m.extra.text())
}

// Dòng báo "đang chờ tin này" được thay bằng tin thật
func (s *store) fillNotice(m *message) (bool, error) {
	res, err := s.db.Exec(`UPDATE messages SET kind=?, body=?, media=?, mime=?, filename=?, size=?, width=?, height=?, forwarded=?, extra=?
		WHERE id=? AND kind='notice' AND deleted=0`, m.Kind, m.Body, m.Media, m.Mime, m.FileName, m.Size, m.Width, m.Height, m.Forwarded, m.extra.text(), m.ID)
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

func (s *store) roomOf(id string) (room string) {
	_ = s.db.QueryRow(`SELECT room FROM messages WHERE id=?`, id).Scan(&room)
	return
}

const messageCols = `m.id, m.room, m.ts, m.sender, COALESCE(p.name,''), COALESCE(p.avatar,''), m.mine, m.kind, m.body, m.media, m.mime, m.filename,
	m.size, m.width, m.height, m.reply_to, m.status, m.error, m.edited, m.deleted, m.forwarded, m.extra`

func scanMessage(row interface{ Scan(...any) error }) (*message, error) {
	var m message
	var more string
	err := row.Scan(&m.ID, &m.Room, &m.TS, &m.Sender, &m.Name, &m.Avatar, &m.Mine, &m.Kind, &m.Body, &m.Media, &m.Mime, &m.FileName,
		&m.Size, &m.Width, &m.Height, &m.ReplyTo, &m.Status, &m.Error, &m.Edited, &m.Deleted, &m.Forwarded, &more)
	if err != nil {
		return nil, err
	}
	if m.Mine {
		m.Avatar = ""
	}
	if m.Deleted {
		m.Body, m.Media, m.FileName = "", "", ""
	} else if more != "" {
		_ = json.Unmarshal([]byte(more), &m.extra)
	} else if c := oldCall(m.Body); c != nil {
		m.Call, m.Body = c, c.text(m.Mine)
	}
	return &m, nil
}

func (s *store) message(id string) (*message, error) {
	return scanMessage(s.db.QueryRow(`SELECT `+messageCols+` FROM messages m LEFT JOIN profiles p ON p.user=m.sender WHERE m.id=? AND m.deleted<2`, id))
}

func (s *store) messages(room string, beforeTS int64, beforeID string, limit int) ([]*message, error) {
	if beforeTS <= 0 {
		beforeTS = 1 << 62
	}
	rows, err := s.db.Query(`SELECT `+messageCols+` FROM messages m LEFT JOIN profiles p ON p.user=m.sender
		WHERE m.room=? AND m.deleted<2 AND (m.ts, m.rowid) < (?, COALESCE((SELECT rowid FROM messages WHERE id=?), 0)) ORDER BY m.ts DESC, m.rowid DESC LIMIT ?`, room, beforeTS, beforeID, limit)
	if err != nil {
		return nil, err
	}
	list := []*message{}
	byID := map[string]*message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		list = append(list, m)
		byID[m.ID] = m
	}
	if err = rows.Close(); err != nil {
		return nil, err
	}
	for i, j := 0, len(list)-1; i < j; i, j = i+1, j-1 {
		list[i], list[j] = list[j], list[i]
	}
	if len(list) == 0 {
		return list, nil
	}
	ids := make([]string, 0, len(list))
	for _, m := range list {
		ids = append(ids, m.ID)
	}
	idJSON, _ := json.Marshal(ids)
	rows, err = s.db.Query(`SELECT r.target, r.emoji, r.sender, COALESCE(p.name,'') FROM reactions r
		LEFT JOIN profiles p ON p.user=r.sender WHERE r.target IN (SELECT value FROM json_each(?))`, string(idJSON))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var target, sender string
		var r reaction
		if err = rows.Scan(&target, &r.Emoji, &sender, &r.Name); err != nil {
			return nil, err
		}
		r.Mine = isMe(sender)
		if m := byID[target]; m != nil {
			m.Reactions = append(m.Reactions, r)
		}
	}
	return list, rows.Err()
}

func (s *store) chats(now int64) ([]*chat, error) {
	rows, err := s.db.Query(`SELECT r.id, r.name, r.avatar, r.dm, r.muted_until,
		MAX(r.other_read_ts, COALESCE((SELECT o.ts FROM messages o WHERE o.room=r.id AND ` + isReply + ` ORDER BY o.ts DESC LIMIT 1), 0)),
		(SELECT COUNT(*) FROM messages u WHERE u.room=r.id AND u.ts>r.read_ts AND u.mine=0 AND u.deleted=0 AND u.kind<>'notice'),
		(SELECT id FROM messages l WHERE l.room=r.id AND l.deleted<2 ORDER BY l.ts DESC, l.rowid DESC LIMIT 1)
		FROM rooms r WHERE r.space=0`)
	if err != nil {
		return nil, err
	}
	list := []*chat{}
	lastIDs := []string{}
	for rows.Next() {
		var c chat
		var mutedUntil int64
		var last sql.NullString
		if err = rows.Scan(&c.ID, &c.Name, &c.Avatar, &c.DM, &mutedUntil, &c.OtherReadTS, &c.Unread, &last); err != nil {
			rows.Close()
			return nil, err
		}
		if !last.Valid {
			continue
		}
		c.Muted = mutedUntil > now
		list = append(list, &c)
		lastIDs = append(lastIDs, last.String)
	}
	if err = rows.Close(); err != nil {
		return nil, err
	}
	for i, c := range list {
		if c.Last, err = s.message(lastIDs[i]); err != nil {
			return nil, err
		}
		if !c.DM {
			if c.Faces, err = s.faces(c.ID); err != nil {
				return nil, err
			}
			if c.SeenBy, err = s.seenBy(c.ID); err != nil {
				return nil, err
			}
		}
		if c.Name == "" {
			c.Name, c.Avatar = s.fallbackName(c)
		}
	}
	return list, nil
}

// Nhóm chưa đặt tên: ghép tên thành viên như Messenger
func (s *store) fallbackName(c *chat) (string, string) {
	rows, err := s.db.Query(`SELECT p.name, p.avatar, p.user FROM members m JOIN profiles p ON p.user=m.user WHERE m.room=? AND p.name<>'' LIMIT 5`, c.ID)
	if err != nil {
		return "", c.Avatar
	}
	defer rows.Close()
	names := []string{}
	avatar := c.Avatar
	for rows.Next() {
		var name, av, user string
		if rows.Scan(&name, &av, &user) != nil || isMe(user) {
			continue
		}
		names = append(names, name)
		if c.DM && avatar == "" {
			avatar = av
		}
	}
	if len(names) == 0 {
		return "Người dùng " + current.name, avatar
	}
	return strings.Join(names, ", "), avatar
}

func (s *store) redact(target string) error {
	res, err := s.db.Exec(`DELETE FROM reactions WHERE id=?`, target)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n > 0 {
		return nil
	}
	return s.exec(`UPDATE messages SET deleted=1, body='', media='', filename='' WHERE id=? AND deleted=0`, target)
}

// Xóa khỏi TeleHub. Giữ lại dòng trống (deleted=2) để tải lại lịch sử thì tin không hiện ra nữa.
func (s *store) hide(target string) error {
	return s.exec(`UPDATE messages SET deleted=2, body='', media='', filename='' WHERE id=?`, target)
}

func (s *store) file(uri string) (path, mime, name string, ok bool) {
	err := s.db.QueryRow(`SELECT path, mime, name FROM files WHERE uri=?`, uri).Scan(&path, &mime, &name)
	return path, mime, name, !errors.Is(err, sql.ErrNoRows) && err == nil
}
