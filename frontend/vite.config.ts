/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

// The C++ server. Override when it runs elsewhere, e.g. on another machine
// reached through an SSH tunnel: SQT_BACKEND=http://localhost:9000 npm run dev
const backend = process.env.SQT_BACKEND ?? "http://localhost:8080";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { proxy: { "/api": backend } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
