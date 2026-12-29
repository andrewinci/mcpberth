import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: "../server/dist/public", emptyOutDir: true },
  server: {
    proxy: Object.fromEntries(
      ["/api", "/auth", "/oauth", "/.well-known", "/mcp", "/sse", "/messages"].map((path) => [
        path,
        "http://localhost:8080",
      ]),
    ),
  },
});
