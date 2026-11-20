import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const buildId = new Date().toISOString();

/**
 * Emits /sw.js with the list of every file in the build, so the installed app (PWA) can open
 * without the server. The version changes whenever any file changes, which makes browsers
 * install the new worker and drop the old files.
 */
function serviceWorker(): Plugin {
  const template = path.resolve(import.meta.dirname, "sw.template.js");
  const publicDir = path.resolve(import.meta.dirname, "public");
  return {
    name: "envelopr-service-worker",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const hash = createHash("sha256");
      const files: string[] = [];
      for (const [fileName, output] of Object.entries(bundle)) {
        if (fileName.endsWith(".map")) continue;
        files.push(`/${fileName}`);
        hash.update(fileName).update(output.type === "chunk" ? output.code : output.source);
      }
      for (const fileName of readdirSync(publicDir)) {
        files.push(`/${fileName}`);
        hash.update(fileName).update(readFileSync(path.join(publicDir, fileName)));
      }
      files.sort();
      const source = readFileSync(template, "utf8")
        .replace("__VERSION__", hash.digest("hex").slice(0, 16))
        .replace("__PRECACHE__", JSON.stringify(files));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), serviceWorker()],
  define: {
    "import.meta.env.VITE_BUILD_ID": JSON.stringify(buildId),
  },
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://localhost:3000" },
      "/healthz": { target: "http://localhost:3000" },
    },
  },
});
