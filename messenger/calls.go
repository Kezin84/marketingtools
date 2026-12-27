package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"

	"maunium.net/go/mautrix/event"
)

// Cuộc gọi thoại hoặc video trong khung chat. Web dựa vào đây để vẽ, chữ của tin chỉ để dự phòng.
type call struct {
	Video   bool   `json:"video"`
	Group   bool   `json:"group,omitempty"`
	Result  string `json:"result,omitempty"` // answered, missed, declined. Rỗng = nền tảng không cho biết
	Seconds int    `json:"seconds,omitempty"`
	Ring    bool   `json:"ring,omitempty"` // mới đổ chuông, chưa rõ kết quả
	Own     bool   `json:"own,omitempty"`  // gọi hoặc nghe bằng chính SUPER SONAI
}

const (
	callAnswered = "answered"
	callMissed   = "missed"
	callDeclined = "declined"

	// Dấu cuộc gọi, do calls.patch và whatsapp-calls.patch thêm vào thư viện
	callKey = "telehub.call"
	// Kết quả của cuộc gọi đổ chuông trước đó chừng này thì ghi vào chính dòng đó
	callMaxAge = 3 * 60 * 60 * 1000
	// Điện thoại gửi nhật ký về, giờ ghi có thể lệch chừng này so với lúc mình gọi
	callOwnSlack = 2 * 60 * 1000
)

var (
	callClock    = regexp.MustCompile(`\((?:(\d+):)?(\d+):(\d\d)\)`)
	callHours    = regexp.MustCompile(`(\d+)\s*(?:giờ|hours?|hrs?)`)
	callMinutes  = regexp.MustCompile(`(\d+)\s*(?:phút|minutes?|mins?)`)
	callSeconds  = regexp.MustCompile(`(\d+)\s*(?:giây|seconds?|secs?)`)
	callMissing  = regexp.MustCompile(`miss|nhỡ|lỡ|no answer|không trả lời|unanswered`)
	callRefused  = regexp.MustCompile(`declin|từ chối|busy|máy bận`)
	callFinished = regexp.MustCompile(`ended|kết thúc`)
	callGrouped  = regexp.MustCompile(`group|nhóm`)
	// Dòng chữ do bản cũ tự ghi. Phải khớp cả dòng để không nhầm với tin người dùng gõ.
	callOld = regexp.MustCompile(`^(?:(?:Audio|Video) call \([\d:]+\)|Missed (?:audio|video) call|Incoming (?:\w+ )?call\. Use the WhatsApp app to answer\.)$`)
)

func firstNumber(re *regexp.Regexp, text string) int {
	if m := re.FindStringSubmatch(text); m != nil {
		n, _ := strconv.Atoi(m[1])
		return n
	}
	return 0
}

func callLength(text string) int {
	if m := callClock.FindStringSubmatch(text); m != nil {
		h, _ := strconv.Atoi(m[1])
		mins, _ := strconv.Atoi(m[2])
		s, _ := strconv.Atoi(m[3])
		return h*3600 + mins*60 + s
	}
	return firstNumber(callHours, text)*3600 + firstNumber(callMinutes, text)*60 + firstNumber(callSeconds, text)
}

// Đọc cuộc gọi từ tin của thư viện, không phải cuộc gọi thì trả về nil
func callOf(c *event.MessageEventContent, raw map[string]any) *call {
	mark, marked := raw[callKey]
	action := c.BeeperActionMessage
	if !marked && (action == nil || action.Type != event.BeeperActionMessageCall) {
		return nil
	}
	var info struct {
		Missed, Declined, Answered, Group bool
		Seconds                           int
		Note                              string
	}
	if data, err := json.Marshal(mark); err == nil {
		_ = json.Unmarshal(data, &info)
	}
	out := &call{Group: info.Group, Seconds: max(info.Seconds, 0)}
	text := strings.ToLower(c.Body + "\n" + info.Note)
	kind := ""
	if action != nil {
		kind = strings.ToLower(string(action.CallType))
		out.Video = strings.Contains(kind, "video")
	} else {
		out.Video = strings.Contains(text, "video")
	}
	if current.linked {
		// WhatsApp: "video", "group" lúc đổ chuông, "ended lý-do" lúc kết thúc
		out.Group = out.Group || strings.Contains(kind, "group")
		reason, ended := strings.CutPrefix(kind, "ended")
		out.Ring = !marked && !ended
		switch {
		case info.Missed, ended && strings.Contains(reason, "timeout"):
			out.Result = callMissed
		case info.Declined, ended && strings.Contains(reason, "reject"):
			out.Result = callDeclined
		case info.Answered, ended && strings.Contains(reason, "accept"):
			out.Result = callAnswered
		}
	} else {
		out.Group = out.Group || callGrouped.MatchString(text)
		switch {
		case info.Missed, callMissing.MatchString(text):
			out.Result = callMissed
		case callRefused.MatchString(text):
			out.Result = callDeclined
		case action == nil && callFinished.MatchString(text):
			out.Result = callAnswered
		case action == nil:
			out.Ring = true // Instagram báo lúc bắt đầu và lúc kết thúc thành hai dòng
		default:
			out.Seconds = callLength(text)
		}
	}
	if out.Result == callMissed || out.Result == callDeclined {
		out.Seconds = 0
	} else if out.Seconds > 0 {
		out.Result = callAnswered
	}
	return out
}

// WhatsApp báo riêng lúc cuộc gọi kết thúc, chỉ để bổ sung cho dòng đổ chuông
func isCallEnd(c *event.MessageEventContent) bool {
	return c.BeeperActionMessage != nil && strings.HasPrefix(string(c.BeeperActionMessage.CallType), "ended")
}

func oldCall(body string) *call {
	if !callOld.MatchString(body) {
		return nil
	}
	text := strings.ToLower(body)
	c := &call{Video: strings.Contains(text, "video"), Group: strings.Contains(text, "group"), Seconds: callLength(text)}
	if strings.HasPrefix(text, "missed") {
		c.Result = callMissed
	} else if c.Seconds > 0 {
		c.Result = callAnswered
	}
	return c
}

func (c *call) text(mine bool) string {
	name := "📞 Cuộc gọi "
	if c.Video {
		name = "📹 Cuộc gọi "
	}
	switch {
	case c.Group:
		name += "nhóm"
	case c.Video:
		name += "video"
	default:
		name += "thoại"
	}
	if c.Result == callMissed && !mine {
		return name + " nhỡ"
	}
	if mine {
		name += " đi"
	} else {
		name += " đến"
	}
	switch {
	case c.Result == callMissed:
		return name + ", không trả lời"
	case c.Result == callDeclined:
		return name + ", đã từ chối"
	case c.Seconds >= 3600:
		return fmt.Sprintf("%s (%d:%02d:%02d)", name, c.Seconds/3600, c.Seconds/60%60, c.Seconds%60)
	case c.Seconds > 0:
		return fmt.Sprintf("%s (%d:%02d)", name, c.Seconds/60, c.Seconds%60)
	}
	return name
}

func (m *message) setCall(c *call) {
	m.Call, m.Kind, m.Body = c, "text", c.text(m.Mine)
	// Đã nghe máy thì không còn gì để đọc: không tính chưa đọc, không báo
	if !m.Mine && c.Result == callAnswered {
		m.Kind = "notice"
	}
}

// Tin báo kết quả được ghi vào dòng lúc đổ chuông. Trả về true thì không cần thêm dòng mới.
func (s *store) endCall(m *message) (bool, error) {
	var ringID string
	err := s.db.QueryRow(`SELECT id FROM messages WHERE room=? AND deleted=0 AND ts BETWEEN ? AND ? AND extra LIKE '%"ring":true%'
		ORDER BY ts DESC, rowid DESC LIMIT 1`, m.Room, m.TS-callMaxAge, m.TS+60_000).Scan(&ringID)
	if err != nil {
		return false, nil // chưa có dòng đổ chuông
	}
	return true, s.fillCall(ringID, m.Call)
}

// Cuộc gọi đến đã nghe hoặc bỏ lỡ ở đây. Dòng đổ chuông có thể đã được điền vội theo tin báo của WhatsApp,
// kết quả của mình mới đúng.
func (s *store) endOwnCall(room string, since time.Time, c *call) (bool, error) {
	var ringID string
	err := s.db.QueryRow(`SELECT id FROM messages WHERE room=? AND mine=0 AND deleted=0 AND ts BETWEEN ? AND ?
		AND extra LIKE '%"call":%' AND extra NOT LIKE '%"own":true%' ORDER BY ts DESC, rowid DESC LIMIT 1`,
		room, since.UnixMilli()-callOwnSlack, time.Now().UnixMilli()+callOwnSlack).Scan(&ringID)
	if err != nil {
		return false, nil
	}
	return true, s.fillCall(ringID, c)
}

func (s *store) fillCall(ringID string, c *call) error {
	ring, err := s.message(ringID)
	if err != nil {
		return err
	}
	next := *c
	next.Ring = false
	if ring.Call != nil {
		next.Video, next.Group = next.Video || ring.Call.Video, next.Group || ring.Call.Group
	}
	ring.setCall(&next)
	return s.exec(`UPDATE messages SET kind=?, body=?, extra=? WHERE id=?`, ring.Kind, ring.Body, ring.extra.text(), ring.ID)
}

// Cuộc gọi bằng SUPER SONAI đã được ghi ngay lúc tắt máy, nhật ký điện thoại gửi về sau thì bỏ qua
func (s *store) hasOwnCall(m *message) bool {
	var n int
	length := int64(m.Call.Seconds) * 1000
	err := s.db.QueryRow(`SELECT COUNT(*) FROM messages WHERE room=? AND mine=? AND ts BETWEEN ? AND ? AND extra LIKE '%"own":true%'`,
		m.Room, m.Mine, m.TS-length-callOwnSlack, m.TS+callOwnSlack).Scan(&n)
	return err == nil && n > 0
}
