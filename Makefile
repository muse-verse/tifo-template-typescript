# SPDX-License-Identifier: MIT-0
.DEFAULT_GOAL := help
IMAGE ?= tifo-typescript:local
.PHONY: help setup run build fmt fmt-check lint typecheck test test-concurrency coverage security check docker-build docker-test clean
help: ## List developer commands.
	@awk 'BEGIN {FS=":.*## "}; /^[a-z-]+:.*## / {printf "%-18s %s\n", $$1, $$2}' $(MAKEFILE_LIST)
setup: ## Install exact dependencies from the lockfile.
	npm ci
run: build ## Start the service.
	npm start
build: ## Compile TypeScript into dist/.
	npm run build
fmt: ## Apply formatting.
	npm run format
fmt-check: ## Check formatting without writing files.
	npm run format:check
lint: ## Run type-aware ESLint.
	npm run lint
typecheck: ## Check TypeScript without writing files.
	npm run typecheck
test: build ## Test the emitted JavaScript.
	npm test
test-concurrency: build ## Test concurrent requests and graceful shutdown.
	node --test --test-name-pattern='concurrent|in-flight|shutdown' test/*.test.mjs
coverage: build ## Report coverage of the emitted code.
	mkdir -p coverage
	bash -o pipefail -c 'npm run coverage | tee coverage/report.txt'
security: ## Audit the lockfile, source, workflows, and built image.
	npm audit --audit-level=high
	./scripts/security repo
	$(MAKE) docker-build
	./scripts/security image "$(IMAGE)"
check: fmt-check lint coverage ## Run formatting, lint, build, tests, and coverage.
docker-build: ## Build the non-root runtime image.
	docker build --tag "$(IMAGE)" .
docker-test: ## Smoke-test the non-root, read-only container.
	./scripts/container-test "$(IMAGE)"
clean: ## Remove only generated JavaScript and the coverage report.
	node --input-type=module -e 'import { rmSync } from "node:fs"; for (const output of ["dist", "coverage"]) rmSync(output, { recursive: true, force: true });'
