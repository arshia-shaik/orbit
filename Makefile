# ORBIT developer commands. Requires: uv, pnpm (Node 20+). Windows: run from Git Bash, or copy the
# underlying commands from README.md.
API := apps/api
WEB := apps/web

.PHONY: help install seed reset api web dev test lint typecheck bench eval e2e build docker-up docker-down clean

help:            ## list targets
	@grep -E '^[a-z-]+:.*##' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-12s %s\n", $$1, $$2}'

install:         ## install backend + frontend dependencies
	cd $(API) && uv sync
	cd $(WEB) && pnpm install

seed:            ## generate the deterministic baseline dataset
	cd $(API) && uv run python -m orbit.cli seed

reset:           ## migrate + restore sandbox from baseline + replay 14 healthy days
	cd $(API) && uv run python -m orbit.cli reset

api:             ## run the API on :8000 (auto-reload)
	cd $(API) && uv run python -m orbit.cli ensure && uv run uvicorn orbit.main:app --port 8000 --reload --reload-dir orbit --timeout-graceful-shutdown 5

web:             ## run the web console on :3000
	cd $(WEB) && pnpm dev

dev:             ## run API and web together
	$(MAKE) -j2 api web

test:            ## backend unit + integration + end-to-end tests
	cd $(API) && uv run pytest

lint:            ## ruff + eslint
	cd $(API) && uv run ruff check orbit tests
	cd $(WEB) && pnpm lint

typecheck:       ## TypeScript
	cd $(WEB) && pnpm typecheck

bench:           ## measured benchmarks → docs/benchmarks.md
	cd $(API) && uv run python -m orbit.bench --sizes 10000,100000,1000000

eval:            ## investigator evaluation on labelled scenarios → docs/evaluation.md
	cd $(API) && uv run python -m orbit.evaluate

e2e:             ## browser end-to-end demo flow (API + web must be running)
	cd $(WEB) && pnpm e2e

build:           ## production build of the web console
	cd $(WEB) && pnpm build

docker-up:       ## full stack in Docker → http://localhost:3000
	docker compose up --build

docker-down:
	docker compose down

clean:           ## delete generated data (baseline, sandbox, database)
	rm -rf data/baseline data/workspaces data/orbit.db*
