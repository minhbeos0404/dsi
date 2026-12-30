import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { dsiRelayPlugin } from "./relay/vite-relay-plugin";

export default defineConfig({
  plugins: [react(), dsiRelayPlugin()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    // Codespaces and the hosted preview use generated hostnames.
    allowedHosts: true,
  },
  preview: {
    host: "0.0.0.0",
    port: 5173,
  },
  build: {
    target: "es2022",
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
  },
});
