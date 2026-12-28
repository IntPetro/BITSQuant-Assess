import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  main: { build: { rollupOptions: { input: "src/main/index.ts" } } },
  preload: {
    build: {
      rollupOptions: {
        input: "src/preload/index.ts",
        // Sandboxed preload scripts must be CommonJS.
        output: { format: "cjs", entryFileNames: "index.cjs" },
      },
    },
  },
  renderer: {
    root: "src/renderer",
    plugins: [
      react(),
      {
        // Live reload needs a socket. The shipped page is not allowed one.
        name: "strict-csp",
        apply: "build",
        transformIndexHtml: (html) => html.replace(" ws://localhost:*", ""),
      },
    ],
    build: {
      rollupOptions: { input: "src/renderer/index.html" },
      chunkSizeWarningLimit: 2000,
    },
  },
});
