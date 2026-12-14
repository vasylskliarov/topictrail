// Smoke-test the extracted Linux binary in a container with no browser or shell.
package main

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if os.Geteuid() == 0 {
		panic("expected an unprivileged account")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/topictrail", "--demo", "--no-browser")
	cmd.Stderr = os.Stderr
	cmd.Env = []string{"PATH="}
	out, err := cmd.StdoutPipe()
	check(err)
	check(cmd.Start())
	line, err := bufio.NewReader(out).ReadString('\n')
	check(err)
	url := regexp.MustCompile(`http://127\.0\.0\.1:[0-9]+`).FindString(line)
	if url == "" {
		panic("no loopback URL")
	}
	client := http.Client{Timeout: 4 * time.Second}
	for path, want := range map[string][]string{
		"/":            {"TopicTrail", "/dist/app.js"},
		"/dist/app.js": {"Stored offset only"},
		"/api/catalog": {"orders.created", "billing-service", "assigned", "stored", "unknown"},
		"/api/partitions?topic=orders.created&group=billing-service": {`"value":"8420"`, `"issue":"missing"`},
	} {
		resp, err := client.Get(url + path)
		check(err)
		data, err := io.ReadAll(resp.Body)
		resp.Body.Close()
		check(err)
		for _, s := range want {
			if resp.StatusCode != 200 || !strings.Contains(string(data), s) {
				panic("unexpected response for " + path)
			}
		}
	}
	check(cmd.Process.Signal(os.Interrupt))
	check(cmd.Wait())
	fmt.Printf("UID %d: %s, embedded UI, demo data and clean exit passed\n", os.Geteuid(), url)
}
