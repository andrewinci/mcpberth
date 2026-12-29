import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  target: "node22",
  // Keep the web build that lands in dist/public.
  clean: ["!public/**"],
  noExternal: ["@mcpberth/shared"],
});
