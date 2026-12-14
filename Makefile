# One command per task. `make help` lists them.
BUILD ?= build
PORT  ?= 8080
HOST  ?= 127.0.0.1

.PHONY: help build test check-docs serve web web-build e2e bench fmt clean paper paper-report paper-watch paper-clean

help:
	@echo "make build      compile the C++ backend into $(BUILD)/"
	@echo "make test       build, then run the C++ tests and the frontend checks (types, lint, unit tests)"
	@echo "make check-docs  fail if a result file is not in docs/results-index.md; test the report-to-LaTeX converter"
	@echo "make web-build  build the frontend into frontend/dist"
	@echo "make serve      build everything and serve the site on http://$(HOST):$(PORT)"
	@echo "make web        frontend dev server with hot reload (needs 'make serve' running)"
	@echo "make e2e        browser tests of the real site (Playwright, headless Chromium, port 18080; needs make build)"
	@echo "make bench      run the default sweep and write a file to results/ (ARGS='...' to change it)"
	@echo "make paper      build the IEEE version, paper/out/main.pdf"
	@echo "make paper-report  build the version in the Honours Project format, paper/out/report.pdf"
	@echo "make fmt        format the C++ and frontend sources"

build:
	cmake -S backend -B $(BUILD) -G Ninja -DCMAKE_BUILD_TYPE=Release
	cmake --build $(BUILD)

test: build check-docs
	ctest --test-dir $(BUILD) --output-on-failure
	cd frontend && npm install --silent && npm run check

paper:
	cd paper && latexmk -pdf main.tex

paper-report:
	cd paper && latexmk -pdf report.tex

paper-watch:
	cd paper && latexmk -pdf -pvc -view=none main.tex

paper-clean:
	cd paper && rm -rf out && latexmk -pdf main.tex

check-docs:
	python3 scripts/check_results.py
	python3 scripts/test_md2tex.py

web-build:
	cd frontend && npm install --silent && npm run build

serve: build web-build
	$(BUILD)/sqt_server --host $(HOST) --port $(PORT) --static frontend/dist --results results

web:
	cd frontend && npm install --silent && npm run dev

e2e: build
	cd frontend && npm install --silent && npx playwright install chromium && npm run build && npx playwright test

bench: build
	$(BUILD)/sqt_bench --n 1000,10000,100000,1000000 --dist uniform,clustered,nested --alloc malloc,arena,scatter $(ARGS)

fmt:
	clang-format -i $$(find backend -path backend/third_party -prune -o \( -name '*.hpp' -o -name '*.cpp' \) -print)
	cd frontend && npm install --silent && npm run format

clean:
	rm -rf $(BUILD) frontend/dist
