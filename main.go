package main

import (
	"context"
	"embed"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"strings"
	"syscall"
	"time"
)

//go:embed web/index.html web/*.svg web/*.css web/dist/*.js
var ui embed.FS

//go:embed LICENSE
var license string

//go:embed THIRD_PARTY_NOTICES.txt
var notices string

const version = "0.1.0-rc.1"

type snapshot struct {
	Status     status      `json:"status,omitempty"`
	MeasuredAt time.Time   `json:"measuredAt"`
	Rows       []partition `json:"rows"`
}

type app struct {
	http.Handler
	session session
	gate    chan struct{}
}

func handler(host string, data demo) *app {
	a := &app{gate: make(chan struct{}, 1)}
	a.session.close()
	if data.rows != nil {
		a.session.Mode = "demo"
		a.session.offline = data
	}
	files, err := fs.Sub(ui, "web")
	if err != nil {
		panic(err)
	}
	static := http.FileServer(http.FS(files))
	slots := make(chan struct{}, 16)
	a.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Content-Security-Policy", "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		origin, site := r.Header.Get("Origin"), r.Header.Get("Sec-Fetch-Site")
		if r.Host != host || (origin != "" && origin != "http://"+host) ||
			(site != "" && site != "none" && site != "same-origin") {
			http.Error(w, "Local requests only", http.StatusForbidden)
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			http.Error(w, "Busy", http.StatusServiceUnavailable)
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			select {
			case a.gate <- struct{}{}:
				defer func() { <-a.gate }()
				if r.Context().Err() == nil {
					a.session.serve(w, r)
				}
			case <-r.Context().Done():
			case <-time.After(11 * time.Second):
				http.Error(w, "Busy", 503)
			}
			return
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			http.Error(w, "Read only", 405)
			return
		}
		switch r.URL.Path {
		case "/", "/styles.css", "/mark.svg", "/dist/app.js", "/dist/model.js":
			static.ServeHTTP(w, r)
		default:
			http.NotFound(w, r)
		}
	})
	return a
}

func openBrowser(url string) {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		cmd = exec.Command("xdg-open", url)
	}
	if err := cmd.Run(); err != nil {
		log.Print("Could not open the browser. Open the printed URL manually.")
	}
}

func main() {
	showVersion := flag.Bool("version", false, "print the version and target")
	showLicenses := flag.Bool("licenses", false, "print the project license and third-party notices")
	noBrowser := flag.Bool("no-browser", false, "print the URL without opening a browser")
	demoMode := flag.Bool("demo", false, "start with the offline synthetic demo")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "TopicTrail · Vasyl Skliarov · https://github.com/vasylskliarov")
		flag.PrintDefaults()
	}
	flag.Parse()
	if *showVersion {
		fmt.Printf("TopicTrail %s %s/%s\n", version, runtime.GOOS, runtime.GOARCH)
		return
	}
	if *showLicenses {
		fmt.Print(license, "\n", notices)
		return
	}
	if flag.NArg() != 0 {
		flag.Usage()
		os.Exit(2)
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		log.Fatalf("Cannot open a local port on 127.0.0.1: %v", err)
	}
	host := listener.Addr().String()
	var initial demo
	if *demoMode {
		initial = newDemo()
	}
	app := handler(host, initial)
	server := &http.Server{
		Handler:           app,
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      24 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    16 << 10,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	url := "http://" + host
	fmt.Printf("TopicTrail · read-only · %s\nPress Ctrl+C to stop.\n", url)
	if !*noBrowser {
		go openBrowser(url)
	}
	done := make(chan error, 1)
	go func() { done <- server.Serve(listener) }()
	select {
	case <-ctx.Done():
		timeout, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		if err := server.Shutdown(timeout); err != nil {
			log.Print(err)
			_ = server.Close()
		}
		app.gate <- struct{}{}
		app.session.close()
	case err := <-done:
		log.Fatal(err)
	}
}
