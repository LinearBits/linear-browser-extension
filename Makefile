# Recipes run at the repository root, reading .nvmrc for the pinned Node version.
NVM := if [ -s "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh" ]; then . "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh" && nvm use >/dev/null; fi
NODE := $(NVM) && { [ "$$(node -v 2>/dev/null)" = "v$$(cat .nvmrc)" ] || { echo "linear-browser-extension needs Node $$(cat .nvmrc) (.nvmrc); current is $$(node -v 2>/dev/null || echo missing)" >&2; exit 1; }; }

.DEFAULT_GOAL := help
.PHONY: help source install arch check typecheck test build package

help:
	@echo "make source | install | arch | check | typecheck | test | build | package"

source:
	@$(NODE) && npm run prepare:sources

install: source
	@$(NODE) && npm ci

arch:
	@$(NODE) && npm run arch

typecheck:
	@$(NODE) && npm run typecheck

check:
	@$(NODE) && npm run check

test:
	@$(NODE) && npm test

build:
	@$(NODE) && npm run build

package:
	@$(NODE) && npm run package
