package fakeworkos

import (
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/url"
)

// Browser drives the hosted pages for a test, and stops where they send it
// back to the application. Like a real one it keeps its cookies, so a second
// SignIn passes straight through.
type Browser struct{ client *http.Client }

func NewBrowser() *Browser {
	jar, _ := cookiejar.New(nil) // errors only on options, and there are none
	return &Browser{client: &http.Client{
		Jar:           jar,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}}
}

func (b *Browser) SignIn(authorizationURL, email string) (*url.URL, error) {
	u, err := url.Parse(authorizationURL)
	if err != nil {
		return nil, err
	}
	res, err := b.client.Get(authorizationURL)
	if err != nil {
		return nil, err
	}
	_ = res.Body.Close()
	if res.StatusCode == http.StatusFound {
		return res.Location()
	}
	u.Path = "/authkit/sign-in"
	return b.submit(u.String(), url.Values{"email": {email}})
}

func (b *Browser) AcceptInvitation(acceptURL string) (*url.URL, error) {
	return b.submit(acceptURL, nil)
}

// Visit follows a link and answers where it leads: the logout URL, say.
func (b *Browser) Visit(link string) (*url.URL, error) {
	res, err := b.client.Get(link)
	return leadsTo(res, err)
}

func (b *Browser) submit(action string, form url.Values) (*url.URL, error) {
	res, err := b.client.PostForm(action, form)
	return leadsTo(res, err)
}

func leadsTo(res *http.Response, err error) (*url.URL, error) {
	if err != nil {
		return nil, err
	}
	_ = res.Body.Close()
	if res.StatusCode != http.StatusFound {
		return nil, fmt.Errorf("fakeworkos: %s %s stayed on the page: status %d",
			res.Request.Method, res.Request.URL.Path, res.StatusCode)
	}
	return res.Location()
}
