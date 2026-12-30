import react from "@vitejs/plugin-react";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";

// The API reads PORT from the shell or .env, so the dev proxy has to as well.
const port = loadEnv("development", process.cwd(), "PORT").PORT || "3000";

export default defineConfig({
  root: "src/web",
  publicDir: "public",
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: { port: 5173, strictPort: true, proxy: { "/api": `http://localhost:${port}` } },
  test: { root: ".", include: ["test/**/*.test.ts"] },
});
