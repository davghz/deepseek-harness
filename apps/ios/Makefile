# Both build hosts produce the same app, CLI and dpkg layout.
export LC_ALL := C
ifneq ($(wildcard /var/jb/usr/lib/node26/node),)
SHELL := /var/jb/usr/bin/bash
NODE := /var/jb/bin/sh /var/jb/usr/bin/node
else
NODE := node
endif

APP := /var/jb/Applications/DeepSeekHarness.app
RUNTIME_INPUTS := runtime.lock $(wildcard runtime/* notices/* tools/*.mjs) tools/assemble.py ../cli/package.json ../../LICENSE ../../THIRD_PARTY_NOTICES.md

.PHONY: package runtime test-package test-host test-installed test-node test-runtime test-logins
package: runtime
	python3 tools/package.py

runtime: build/Runtime/dependencies.json
build/Runtime/dependencies.json: $(RUNTIME_INPUTS)
	python3 tools/assemble.py $(if $(filter 1,$(OFFLINE)),--offline)
	@touch $@

test-package:
	python3 tests/package.py
	python3 tests/retire.py
	$(NODE) tests/webkit.mjs build/Runtime
	$(NODE) tests/draft.mjs build/Runtime
	$(NODE) tests/device-models.mjs build/Runtime

test-host: runtime
	$(MAKE) -f Theos.mk build/host-test
	@set -eu; home=$$(mktemp -d); trap 'rm -rf "$$home"' EXIT; \
		build/host-test "$$PWD/build/Runtime" "$$home"

test-node: runtime
	/var/jb/bin/sh build/Runtime/node tests/node.mjs

test-runtime: runtime
	python3 tests/runtime.py build/Runtime

test-installed:
	/var/jb/bin/sh "$(APP)/Runtime/node" tests/node.mjs
	python3 tests/runtime.py "$(APP)/Runtime"
	python3 tests/session.py /var/jb/usr/bin/dsh
	python3 tests/app.py

test-logins:
	python3 tests/device-login.py /var/jb/usr/bin/dsh
