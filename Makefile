.PHONY: all clean deps compile package install uninstall publish update

VERSION = $(shell node -p "require('./package.json').version")
VSIX = scimax-vscode-$(VERSION).vsix
CODE = /Applications/Visual\ Studio\ Code.app/Contents/Resources/app/bin/code

all: package

deps:
	npm install

compile: deps
	npm run compile
	@# Copy theme assets to output directory
	mkdir -p out/publishing/themes/bookTheme/assets
	cp -r src/publishing/themes/bookTheme/assets/* out/publishing/themes/bookTheme/assets/

package: compile
	npm run package

install: package
	$(CODE) --install-extension $(VSIX) --force
	npm link

uninstall:
	$(CODE) --uninstall-extension scimax-vscode

install-latest:
	@echo "Downloading latest release from GitHub..."
	@rm -f scimax-vscode-*.vsix
	gh release download --pattern "*.vsix" --repo jkitchin/scimax_vscode
	@echo "Installing..."
	$(CODE) --install-extension scimax-vscode-*.vsix --force
	@echo "Done. Reload VS Code to activate."

# Switch to main, fast-forward from origin, rebuild and install.
# Any uncommitted change to a tracked file stops the update untouched.
update:
	@set -e; \
	git fetch origin; \
	if [ -n "$$(git status --porcelain --untracked-files=no)" ]; then \
	  echo "Uncommitted changes; commit them (on a branch) or stash them first:"; \
	  git status --short --untracked-files=no; \
	  exit 1; \
	fi; \
	git switch -q main; \
	git pull --ff-only origin main
	$(MAKE) install

publish: package
	vsce publish

clean:
	rm -rf out node_modules *.vsix
