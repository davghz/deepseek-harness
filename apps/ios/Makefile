# Run GNU make directly in the rootless bootstrap.
THEOS ?= /var/mobile/theos
SHELL := /var/jb/usr/bin/bash
export SHELL
export LC_ALL := C
ARCHS := arm64
TARGET := iphone:clang:15.6:15.0
THEOS_PACKAGE_SCHEME := rootless
FINALPACKAGE := 1
TARGET_CC := clang-16
TARGET_CXX := clang++-16
TARGET_LD := clang-16
TARGET_STRIP := llvm-strip-16
TARGET_LIPO :=
TARGET_DSYMUTIL :=
_THEOS_PLATFORM_DPKG_DEB := dpkg-deb
THEOS_PLATFORM_DEB_COMPRESSION_TYPE := gzip
THEOS_PLATFORM_DEB_COMPRESSION_LEVEL := 6

include $(THEOS)/makefiles/common.mk
# Rootless has no /usr/bin/env for Theos's helper shebang. dpkg-deb can set
# archive ownership without running the build as root.
FAKEROOT := $(SHELL) $(THEOS_BIN_PATH)/fakeroot.sh -p "$(_THEOS_LOCAL_DATA_DIR)/fakeroot"
_THEOS_PLATFORM_DPKG_DEB := dpkg-deb --root-owner-group

APPLICATION_NAME := DSHLocal
DSHLocal_FILES := $(wildcard Sources/*.m)
DSHLocal_CFLAGS := -fobjc-arc -fblocks -Wall -Wextra -Wno-unused-parameter
DSHLocal_FRAMEWORKS := Foundation UIKit WebKit
DSHLocal_CODESIGN_FLAGS := -Sentitlements.plist
DSHLocal_RESOURCE_DIRS := Resources

include $(THEOS_MAKE_PATH)/application.mk

HOST_FLAGS := -target arm64-apple-ios15.0 -isysroot $(SYSROOT) -ISources -fobjc-arc -fblocks -Wall -Wextra -Werror -Wno-unused-parameter

build/host-test: tests/host.m Sources/DSHHost.m Sources/DSHHost.h
	@mkdir -p build
	$(TARGET_CC) $(HOST_FLAGS) tests/host.m Sources/DSHHost.m -framework Foundation -o $@
	ldid -S $@

.PHONY: test-host
test-host: build/host-test runtime
	@set -eu; home=$$(mktemp -d); trap 'python3 -c "import shutil,sys; shutil.rmtree(sys.argv[1])" "$$home"' EXIT; \
		build/host-test "$$PWD/build/Runtime" "$$home"

RUNTIME_INPUTS := runtime.lock $(wildcard runtime/*) tools/assemble.py tools/adapt.mjs ../cli/package.json ../../LICENSE ../../THIRD_PARTY_NOTICES.md
APP_STAGE := $(THEOS_STAGING_DIR)/Applications/DSHLocal.app
WEB_ICON := ../web/public/apple-touch-icon.png

.PHONY: runtime test-runtime
runtime: build/Runtime/dependencies.json

build/Runtime/dependencies.json: $(RUNTIME_INPUTS)
	python3 tools/assemble.py $(if $(filter 1,$(OFFLINE)),--offline)
	@touch $@

build/icon: tools/icon.m
	@mkdir -p build
	$(TARGET_CC) $(HOST_FLAGS) $< -framework Foundation -framework ImageIO -framework CoreGraphics -o $@
	ldid -S $@

after-stage:: runtime build/icon
	@echo "Staging WebKit resources and CLI runtime"
	@cp "$(WEB_ICON)" "$(APP_STAGE)/AppIcon60x60@3x.png"
	@build/icon "$(WEB_ICON)" "$(APP_STAGE)/AppIcon60x60@2x.png"
	@cp -R build/Runtime "$(APP_STAGE)/"
	@ldid -Sentitlements.plist "$(APP_STAGE)"

test-runtime: runtime
	python3 tests/runtime.py build/Runtime

.PHONY: test-node test-installed
test-node: runtime
	/var/jb/bin/sh build/Runtime/node tests/node.mjs

MOBILE_APP := /var/jb/var/mobile/Applications/DSHLocal.app
test-installed:
	/var/jb/bin/sh "$(MOBILE_APP)/Runtime/node" tests/node.mjs
	python3 tests/runtime.py "$(MOBILE_APP)/Runtime"
	python3 tests/session.py /var/jb/var/mobile/bin/dsh-theos
