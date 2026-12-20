# Run GNU make directly in the rootless bootstrap.
ifeq ($(wildcard /var/jb/usr/lib/node26/node),)
THEOS ?= $(HOME)/theos
TARGET := iphone:clang:18.5:15.0
else
THEOS ?= /var/mobile/theos
SHELL := /var/jb/usr/bin/bash
export SHELL
TARGET := iphone:clang:15.6:15.0
TARGET_CC := clang-16
TARGET_CXX := clang++-16
TARGET_LD := clang-16
TARGET_STRIP := llvm-strip-16
TARGET_LIPO :=
TARGET_DSYMUTIL :=
_THEOS_PLATFORM_DPKG_DEB := dpkg-deb
THEOS_PLATFORM_DEB_COMPRESSION_TYPE := gzip
THEOS_PLATFORM_DEB_COMPRESSION_LEVEL := 6

endif
export LC_ALL := C
ARCHS := arm64
THEOS_PACKAGE_SCHEME := rootless
FINALPACKAGE := 1
include $(THEOS)/makefiles/common.mk
ifneq ($(wildcard /var/jb/usr/lib/node26/node),)
# Rootless has no /usr/bin/env for Theos's helper shebang. dpkg-deb can set
# archive ownership without running the build as root.
FAKEROOT := $(SHELL) $(THEOS_BIN_PATH)/fakeroot.sh -p "$(_THEOS_LOCAL_DATA_DIR)/fakeroot"
_THEOS_PLATFORM_DPKG_DEB := dpkg-deb --root-owner-group

endif

APPLICATION_NAME := DeepSeekHarness
DeepSeekHarness_FILES := $(wildcard Sources/*.m)
DeepSeekHarness_CFLAGS := -fobjc-arc -fblocks -Wall -Wextra -Wno-unused-parameter
DeepSeekHarness_FRAMEWORKS := Foundation UIKit WebKit CoreGraphics
DeepSeekHarness_CODESIGN_FLAGS := -Icom.davghz.deepseekharness -Cadhoc -Sentitlements.plist
DeepSeekHarness_LDFLAGS := -Wl,-no_uuid
DeepSeekHarness_RESOURCE_DIRS := Resources

include $(THEOS_MAKE_PATH)/application.mk

HOST_FLAGS := -target arm64-apple-ios15.0 -isysroot $(SYSROOT) -ISources -fobjc-arc -fblocks -Wall -Wextra -Werror -Wno-unused-parameter

build/host-test: tests/host.m Sources/DSHHost.m Sources/DSHHost.h Sources/DSHBrowser.m Sources/DSHBrowser.h
	@mkdir -p build
	$(TARGET_CC) $(HOST_FLAGS) tests/host.m Sources/DSHHost.m Sources/DSHBrowser.m -framework Foundation -o $@
	ldid -S $@

# Command-line helpers share the app's minimum OS and run as mobile.
HELPER_FLAGS := -target arm64-apple-ios15.0 -isysroot $(SYSROOT) -O2 -Wall -Wextra -Werror -Wl,-no_uuid

build/Runtime/dsh-image: Helpers/image.m
	@mkdir -p build/Runtime
	$(TARGET_CC) $(HELPER_FLAGS) -fobjc-arc -fblocks $< -framework Foundation -framework CoreGraphics -framework ImageIO -o $@
	ldid -S $@

build/Runtime/dsh-pty: Helpers/pty.c
	@mkdir -p build/Runtime
	$(TARGET_CC) $(HELPER_FLAGS) $< -o $@
	ldid -S $@

build/picker-test: tests/picker.m Sources/DSHHost.m Sources/DSHHost.h Sources/DSHPageColors.m Sources/DSHPageColors.h
	@mkdir -p build
	$(TARGET_CC) $(HOST_FLAGS) tests/picker.m Sources/DSHHost.m Sources/DSHPageColors.m -framework Foundation -framework WebKit -framework UIKit -framework CoreGraphics -o $@
	ldid -S $@
