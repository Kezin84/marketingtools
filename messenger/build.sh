#!/bin/sh
# Biên dịch phần tin nhắn cá nhân cho điện thoại (Termux, arm64). Cần Go 1.27 trở lên.
# Dùng: ./build.sh <thư-mục-dist-của-worker>   → tạo dist/bin/fbmsg
# Phần kết nối Messenger là thư viện mautrix-meta (giấy phép AGPL-3.0).
set -e
out="${1:?Thiếu thư mục dist}/bin"
mkdir -p "$out"
CGO_ENABLED=0 GOOS=android GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o "$out/fbmsg" .
