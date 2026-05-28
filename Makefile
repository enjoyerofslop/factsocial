# factSocial build targets
#
# Bump VERSION when you bump manifest.json + manifest.chrome.json so the
# output filenames track the manifest version.

VERSION := 0.3.0

XPI := factsocial-$(VERSION).xpi
ZIP := factsocial-chrome-$(VERSION).zip

# Files shared between both browsers
SHARED := background.js prompts content ui icons lib

# zip exclude pattern (one -x per pattern)
EXCLUDES := -x "*.DS_Store" -x "*.swp" -x "*~" -x "*.bak" -x "prompts/*.md"

.PHONY: all firefox chrome clean help

help:
	@echo "factSocial build targets:"
	@echo "  make firefox  - Build $(XPI) (Mozilla MV2)"
	@echo "  make chrome   - Build $(ZIP) (Chromium MV3)"
	@echo "  make all      - Build both"
	@echo "  make clean    - Remove built artifacts and build/ directory"
	@echo "  make help     - This message"
	@echo ""
	@echo "Current VERSION = $(VERSION)"
	@echo "Bump VERSION here AND in manifest.json + manifest.chrome.json together."

all: firefox chrome

firefox:
	@echo "Building $(XPI)…"
	@rm -f $(XPI)
	@zip -r $(XPI) manifest.json $(SHARED) $(EXCLUDES) >/dev/null
	@echo "→ $(XPI) ($$(wc -c < $(XPI) | tr -d ' ') bytes)"

chrome:
	@echo "Building $(ZIP)…"
	@rm -rf build/chrome
	@mkdir -p build/chrome
	@cp manifest.chrome.json build/chrome/manifest.json
	@cp background.js build/chrome/
	@cp -R prompts content ui icons lib build/chrome/
	@rm -f $(ZIP)
	@cd build/chrome && zip -r ../../$(ZIP) . $(EXCLUDES) >/dev/null
	@echo "→ $(ZIP) ($$(wc -c < $(ZIP) | tr -d ' ') bytes)"

clean:
	@rm -f factsocial-*.xpi factsocial-chrome-*.zip
	@rm -rf build/
	@echo "Cleaned built artifacts and build/ directory."
