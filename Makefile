export PATH := $(CURDIR)/.cache/rc/go/bin:$(PATH)
export GOPATH := $(CURDIR)/.cache/rc/gopath
export GOMODCACHE := $(CURDIR)/.cache/modules
export GOCACHE := $(CURDIR)/.cache/go
export npm_config_cache := $(CURDIR)/.cache/npm
export PLAYWRIGHT_BROWSERS_PATH := $(CURDIR)/.cache/playwright
export GOTOOLCHAIN := local

.PHONY: build ui test race check e2e capture
build: ui
	CGO_ENABLED=0 go build -trimpath -o bin/topictrail .

node_modules/.package-lock.json: package.json package-lock.json
	npm ci --ignore-scripts --no-fund --no-audit
	touch $@

ui: node_modules/.package-lock.json
	npm run build

test: ui
	test -z "$$(gofmt -l *.go tests/portable/main.go)"
	env go vet ./...
	env go test ./...
	npm test

race: ui
	env go test -race ./...

check: test race e2e

e2e: build
	npm run e2e

capture: build
	node node_modules/playwright-core/cli.js install ffmpeg
	npm run e2e -- --capture

.PHONY: integration
integration: build
	python3 -B tests/kafka/run.py

.PHONY: package fixture
package: ui
	python3 -B scripts/package.py

fixture:
	python3 -B tests/kafka/run.py --fixture

.PHONY: verify-package
verify-package: build package
	python3 -B scripts/verify.py

.PHONY: smoke-linux
smoke-linux:
	test -z "$$(gofmt -l tests/portable/main.go)"
	python3 -B tests/portable/run.py "$(DOCKER_SOCKET)"

.PHONY: scale
scale: ui
	TT_SCALE=1 go test -count=1 -v -run '^Test(LargeCatalog|ScaleBrowser)$$' .

.PHONY: source
source:
	python3 -B scripts/source.py
