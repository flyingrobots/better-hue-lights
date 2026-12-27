import { fileURLToPath, URL } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    // The page shares src/spatial-shaders.ts and src/space-match.ts with the server.
    fs: { allow: [".."] },
    proxy: {
      // The server compares the page's origin with the host it was asked for, so the host has to stay the page's own.
      "/api": { target: "http://127.0.0.1:4527", changeOrigin: false },
    },
  },
});
