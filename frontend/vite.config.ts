import { defineConfig } from "vite";

// The C++ server. Override when it runs elsewhere, e.g. on another machine
// reached through an SSH tunnel: SQT_BACKEND=http://localhost:9000 npm run dev
const backend = process.env.SQT_BACKEND ?? "http://localhost:8080";

export default defineConfig({
  server: { proxy: { "/api": backend } },
});
