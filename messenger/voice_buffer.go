package main

import (
	"encoding/binary"
	"io"
	"sync"

	"github.com/purpshell/meowcaller"
)

const (
	// Gom đủ chừng này mới bắt đầu nói, để mạng giật nhẹ không bị ngắt tiếng
	voicePrefill = meowcaller.SampleRate * 80 / 1000
	voiceMaxWait = meowcaller.SampleRate * 240 / 1000
	voiceStep    = meowcaller.SampleRate * 40 / 1000
	voiceLimit   = meowcaller.SampleRate // dồn quá 1 giây thì bỏ phần cũ
	// Trong chừng này lượt mà lúc nào cũng thừa tiếng thì bỏ phần thừa cho bớt trễ
	voiceWindow = 50
)

// Tiếng từ trình duyệt tới lúc nhanh lúc chậm, còn cuộc gọi lấy đều mỗi 60 ms.
type voiceBuffer struct {
	lock    sync.Mutex
	pcm     []float32
	opened  bool
	closed  bool
	playing bool
	wait    int // chờ gom bao nhiêu mẫu, mạng càng giật càng dài
	spare   int // phần thừa ít nhất trong các lượt gần đây
	turns   int
}

// Trước khi hai bên nghe máy thì không giữ tiếng nào
func (v *voiceBuffer) open() {
	v.lock.Lock()
	defer v.lock.Unlock()
	v.opened = true
}

func (v *voiceBuffer) shut() {
	v.lock.Lock()
	defer v.lock.Unlock()
	v.closed, v.pcm = true, nil
}

func (v *voiceBuffer) push(data []byte) {
	v.lock.Lock()
	defer v.lock.Unlock()
	if !v.opened || v.closed {
		return
	}
	for i := 0; i+1 < len(data); i += 2 {
		v.pcm = append(v.pcm, float32(int16(binary.LittleEndian.Uint16(data[i:])))/32768)
	}
	if extra := len(v.pcm) - voiceLimit; extra > 0 {
		v.pcm = append([]float32(nil), v.pcm[extra:]...)
	}
}

// Trả về rỗng thì thư viện gửi im lặng
func (v *voiceBuffer) ReadFrame() ([]float32, error) {
	v.lock.Lock()
	defer v.lock.Unlock()
	if v.closed {
		return nil, io.EOF
	}
	if v.wait == 0 {
		v.wait = voicePrefill
	}
	if !v.playing {
		if len(v.pcm) < max(v.wait, meowcaller.FrameSamples) {
			return nil, nil
		}
		v.playing, v.turns = true, 0
	}
	if len(v.pcm) < meowcaller.FrameSamples {
		v.playing = false
		v.wait = min(voiceMaxWait, v.wait+voiceStep)
		return nil, nil
	}
	frame := append([]float32(nil), v.pcm[:meowcaller.FrameSamples]...)
	v.pcm = v.pcm[meowcaller.FrameSamples:]
	v.trim()
	return frame, nil
}

func (v *voiceBuffer) trim() {
	if v.turns == 0 || len(v.pcm) < v.spare {
		v.spare = len(v.pcm)
	}
	if v.turns++; v.turns < voiceWindow {
		return
	}
	v.turns = 0
	v.wait = max(voicePrefill, v.wait-voiceStep/2)
	if extra := v.spare - v.wait; extra > 0 {
		v.pcm = v.pcm[extra:]
	}
}

func (v *voiceBuffer) Close() error { return nil }

func toPCM16(frame []float32) []byte {
	out := make([]byte, len(frame)*2)
	for i, s := range frame {
		binary.LittleEndian.PutUint16(out[i*2:], uint16(int16(max(-32768, min(32767, s*32768)))))
	}
	return out
}
