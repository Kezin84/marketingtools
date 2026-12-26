// Package webp thay cho go.mau.fi/webp, vốn cần trình biên dịch C cho Android. mautrix-whatsapp chỉ dùng nó
// để vẽ lại ảnh thành nhãn dán, SUPER SONAI chỉ gửi nhãn dán có sẵn nên ở đây chỉ cần báo lỗi. Ảnh webp vẫn đọc được bằng
// golang.org/x/image/webp.
package webp

import (
	"errors"
	"image"
	"io"
)

type Options struct {
	Lossless bool
	Quality  float32
	Exact    bool
}

func Encode(io.Writer, image.Image, *Options) error {
	return errors.New("không tạo được nhãn dán")
}
