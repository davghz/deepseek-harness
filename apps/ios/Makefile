# Both build hosts produce the same app, CLI and dpkg layout.
export LC_ALL := C
.DEFAULT_GOAL := package
ifneq ($(wildcard /var/jb/usr/lib/node26/node),)
SHELL := /var/jb/usr/bin/bash
NODE := /var/jb/bin/sh /var/jb/usr/bin/node
else
NODE := node
endif

APP := /var/jb/Applications/DeepSeekHarness.app
OFFLINE_FLAG := $(if $(filter 1,$(OFFLINE)),--offline)

.PHONY: prepare package runtime test-package test-host test-picker test-installed test-node test-runtime test-logins
prepare:
	python3 tools/check-master.py $(OFFLINE_FLAG)
	cd ../.. && pnpm run build:official
	python3 tools/workspace.py $(OFFLINE_FLAG)

package: runtime
	python3 tools/package.py

runtime:
ifeq ($(OFFLINE_FLAG),)
	@test -f ../../.cache/ios/workspace.json || $(MAKE) prepare
endif
	python3 tools/assemble.py $(OFFLINE_FLAG)
	$(MAKE) -f Theos.mk build/Runtime/dsh-image build/Runtime/dsh-pty

test-package:
	python3 tests/check-master.py
	python3 tests/workspace.py
	python3 tests/package.py
	python3 tests/retire.py
	$(NODE) tests/webkit.mjs build/Runtime
	$(NODE) tests/terminal-keys.mjs build/Runtime
	$(NODE) tests/draft.mjs build/Runtime
	$(NODE) tests/device-models.mjs build/Runtime
	$(NODE) tests/provider-settings.mjs build/Runtime
	$(NODE) tests/model-selection.mjs build/Runtime

test-host: runtime
	$(MAKE) -f Theos.mk build/host-test
	@set -eu; home=$$(mktemp -d); trap 'rm -rf "$$home"' EXIT; \
		build/host-test "$$PWD/build/Runtime" "$$home"

test-picker:
	$(MAKE) -f Theos.mk build/picker-test
	python3 tests/picker.py "$(APP)/Runtime"

test-node: runtime
	/var/jb/bin/sh build/Runtime/node tests/node.mjs
	/var/jb/bin/sh build/Runtime/node tests/terminal.mjs
	/var/jb/bin/sh build/Runtime/node tests/image.mjs

test-runtime: runtime
	python3 tests/runtime.py build/Runtime
	python3 tests/plugin.py build/Runtime

test-installed:
	/var/jb/bin/sh "$(APP)/Runtime/node" tests/node.mjs
	/var/jb/bin/sh "$(APP)/Runtime/node" tests/terminal.mjs
	/var/jb/bin/sh "$(APP)/Runtime/node" tests/image.mjs
	python3 tests/runtime.py "$(APP)/Runtime"
	python3 tests/plugin.py "$(APP)/Runtime"
	python3 tests/session.py /var/jb/usr/bin/dsh
	python3 tests/app.py

test-logins:
	python3 tests/device-login.py /var/jb/usr/bin/dsh
	/var/jb/bin/sh "$(APP)/Runtime/node" tests/device-tools.mjs --image
