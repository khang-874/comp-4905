import { defineConfig } from "@playwright/test";

// Browser tests of the real site against the real backend (`make e2e`). Not part of `npm run check` or `make test`: they
// need the C++ server built and frontend/dist built. Port 18080, so a `make serve` on 8080 is left alone.
export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:18080", viewport: { width: 1440, height: 900 }, screenshot: "only-on-failure" },
  webServer: {
    command: "../build/sqt_server --host 127.0.0.1 --port 18080 --static dist --results ../results",
    url: "http://127.0.0.1:18080",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
