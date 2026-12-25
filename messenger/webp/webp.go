// Package webp thay cho go.mau.fi/webp, vốn cần trình biên dịch C cho Android. mautrix-whatsapp chỉ dùng nó
// để tạo nhãn dán, SUPER SONAI không gửi nhãn dán nên ở đây chỉ cần báo lỗi. Ảnh webp vẫn đọc được bằng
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
