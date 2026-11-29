import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

// Builds ONE self-contained file: dist/widget.js (JS + CSS inlined, rendered in a Shadow DOM).
export default defineConfig({
  plugins: [preact()],
  build: {
    lib: { entry: "src/main.tsx", name: "SupportWidget", formats: ["iife"], fileName: () => "widget.js" },
    target: "es2018",
    cssCodeSplit: false,
    minify: true,
  },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
