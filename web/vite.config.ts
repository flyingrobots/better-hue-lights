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
    // The floorplan draws with the server's own src/spatial-shaders.ts.
    fs: { allow: [".."] },
    proxy: {
      "/api": "http://127.0.0.1:4527",
    },
  },
});
