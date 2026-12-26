package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"github.com/rs/zerolog"
	"go.mau.fi/mautrix-meta/pkg/messagix"
	"go.mau.fi/mautrix-meta/pkg/messagix/cookies"
	"go.mau.fi/mautrix-meta/pkg/messagix/httpclient"
	"go.mau.fi/mautrix-meta/pkg/messagix/types"
)

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

// Ở Việt Nam, www.facebook.com chuyển sang web.facebook.com. Cookie phải đi theo, nếu không Facebook coi như
// chưa đăng nhập. Chuyển ra ngoài Facebook thì không được gửi cookie. Bản vá nằm ở web-facebook.patch.
func TestCookieFollowsFacebookRedirect(t *testing.T) {
	load := func(target string) (map[string]string, error) {
		c := &cookies.Cookies{Platform: types.Facebook}
		c.UpdateValues(map[cookies.MetaCookieName]string{"c_user": "100000000000001", "xs": "phien-thu", "datr": "may-thu"})
		client := messagix.NewClient(c, zerolog.Nop(), &messagix.Config{})
		seen := map[string]string{}
		client.GetHTTP().SetTransportOverride(roundTrip(func(r *http.Request) (*http.Response, error) {
			key := r.URL.Scheme + "://" + r.URL.Host
			if _, ok := seen[key]; !ok {
				seen[key] = r.Header.Get("Cookie")
			}
			resp := &http.Response{StatusCode: 200, Proto: "HTTP/1.1", ProtoMajor: 1, ProtoMinor: 1, Header: http.Header{}, Request: r, Body: io.NopCloser(strings.NewReader("<html></html>"))}
			next := ""
			if key == "https://www.facebook.com" {
				next = target
			} else if !strings.Contains(r.Header.Get("Cookie"), "xs=phien-thu") && r.URL.Path != "/login.php" {
				next = key + "/login.php?next=messages"
			}
			if next != "" {
				resp.StatusCode = 302
				resp.Header.Set("Location", next)
			}
			return resp, nil
		}))
		_, _, err := client.LoadMessagesPage(context.Background())
		return seen, err
	}

	seen, err := load("https://web.facebook.com/messages?_rdc=1&_rdr")
	if seen["https://web.facebook.com"] == "" || seen["https://web.facebook.com"] != seen["https://www.facebook.com"] {
		t.Errorf("cookie không đi theo sang web.facebook.com: %q", seen)
	}
	if errors.Is(err, httpclient.ErrTokenInvalidated) {
		t.Errorf("vẫn bị coi là hết phiên: %v", err)
	}
	for _, bad := range []string{"https://web.facebook.com.evil.test", "https://evilfacebook.com", "http://web.facebook.com"} {
		if seen, _ = load(bad + "/messages"); seen[bad] != "" {
			t.Errorf("gửi cookie tới %s", bad)
		}
	}
}
