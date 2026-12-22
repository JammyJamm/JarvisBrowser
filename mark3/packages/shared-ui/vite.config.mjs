import { defineConfig } from "vite";
import fs from "node:fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rendererRoot = path.resolve(__dirname, "../../main/renderer");
const outDir = path.resolve(__dirname, "dist");

function copyIconsPlugin() {
  return {
    name: "copy-feather-icons",
    writeBundle() {
      const srcDir = path.join(rendererRoot, "icon");
      if (!fs.existsSync(srcDir)) return;
      const destDirs = [
        path.join(outDir, "icon"),
        path.join(outDir, "assets", "icon"),
      ];
      for (const destDir of destDirs) {
        fs.mkdirSync(destDir, { recursive: true });
        for (const file of fs.readdirSync(srcDir)) {
          if (file.endsWith(".svg")) {
            fs.copyFileSync(path.join(srcDir, file), path.join(destDir, file));
          }
        }
      }
    },
  };
}

export default defineConfig({
  root: rendererRoot,
  base: "./",
  envDir: path.resolve(__dirname, "../.."),
  resolve: {
    alias: {
      "@jarvis/browser-core": path.resolve(__dirname, "../browser-core/src/index.js"),
      "@jarvis/bookmarks": path.resolve(__dirname, "../bookmarks/src/index.js"),
      "@jarvis/history": path.resolve(__dirname, "../history/src/index.js"),
      "@jarvis/settings": path.resolve(__dirname, "../settings/src/index.js"),
      "@jarvis/downloads": path.resolve(__dirname, "../downloads/src/index.js"),
      "@jarvis/page-intelligence": path.resolve(__dirname, "../page-intelligence/src/index.js"),
      "@jarvis/shared-bridge": path.resolve(__dirname, "./src/platform-bridge.js"),
    },
  },
  plugins: [copyIconsPlugin()],
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: false,
    target: "es2022",
  },
});
