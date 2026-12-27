#!/bin/sh
# Biên dịch phần tin nhắn cá nhân cho điện thoại (Termux, arm64). Cần Go 1.27 trở lên.
# Dùng: ./build.sh <thư-mục-dist-của-worker>   → tạo dist/bin/fbmsg
# Phần kết nối là thư viện mautrix-meta và mautrix-whatsapp (giấy phép AGPL-3.0), mautrix-meta có sửa theo
# forwarded.patch để biết tin nào là tin chuyển tiếp, web-facebook.patch để giữ cookie khi Facebook chuyển
# www.facebook.com sang web.facebook.com, group-picture.patch để không sót ảnh nhóm, và calls.patch,
# whatsapp-calls.patch để biết cuộc gọi nhỡ hay đã nghe.
# Phần gọi WhatsApp là thư viện meowcaller (giấy phép MIT). Bản gốc dùng một bản sao của whatsmeow, ở đây đổi về
# đúng whatsmeow đang dùng, bỏ phần đọc tệp mp3 và ghi âm, sửa thêm theo meowcaller.patch.
set -e
out="${1:?Thiếu thư mục dist}/bin"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$(dirname "$0")"
rm -rf .build
trap 'rm -rf .build' EXIT
mkdir .build
go mod download go.mau.fi/mautrix-meta
cp -r "$(go list -m -f '{{.Dir}}' go.mau.fi/mautrix-meta)" .build/meta
chmod -R u+w .build/meta
patch -s -d .build/meta -p1 < forwarded.patch
patch -s -d .build/meta -p1 < web-facebook.patch
patch -s -d .build/meta -p1 < group-picture.patch
patch -s -d .build/meta -p1 < calls.patch
go mod download go.mau.fi/mautrix-whatsapp
cp -r "$(go list -m -f '{{.Dir}}' go.mau.fi/mautrix-whatsapp)" .build/whatsapp
chmod -R u+w .build/whatsapp
patch -s -d .build/whatsapp -p1 < whatsapp-calls.patch
go mod download github.com/purpshell/meowcaller
cp -r "$(go list -m -f '{{.Dir}}' github.com/purpshell/meowcaller)" .build/meowcaller
chmod -R u+w .build/meowcaller
(cd .build/meowcaller && rm -rf examples diag/extension diag/extension-server source.go sink.go && find . -name '*_test.go' -exec rm {} +)
patch -s -d .build/meowcaller -p1 < meowcaller.patch
grep -rl github.com/polymorfa/hypermeow --include='*.go' .build/meowcaller | xargs sed -i 's#github.com/polymorfa/hypermeow#go.mau.fi/whatsmeow#g'
(cd .build/meowcaller && go mod edit -droprequire github.com/polymorfa/hypermeow -droprequire github.com/polymorfa/libsignal-protocol-go -droprequire github.com/hajimehoshi/go-mp3 -droprequire github.com/pion/opus)
cp go.mod .build/build.mod
cp go.sum .build/build.sum
go mod edit -replace go.mau.fi/mautrix-meta=./.build/meta .build/build.mod
go mod edit -replace go.mau.fi/mautrix-whatsapp=./.build/whatsapp .build/build.mod
go mod edit -replace github.com/purpshell/meowcaller=./.build/meowcaller .build/build.mod
go vet -modfile=.build/build.mod .
CGO_ENABLED=0 go test -modfile=.build/build.mod .
CGO_ENABLED=0 GOOS=android GOARCH=arm64 go build -modfile=.build/build.mod -trimpath -ldflags="-s -w" -o "$out/fbmsg" .
