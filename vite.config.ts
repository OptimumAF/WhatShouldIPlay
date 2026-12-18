import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function buildSha(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

export default defineConfig({
  base: "./",
  define: { "import.meta.env.VITE_BUILD_SHA": JSON.stringify(buildSha()) },
  plugins: [
    react(),
    {
      name: "offline-shell-manifest",
      apply: "build",
      writeBundle(options, bundle) {
        const outDir = options.dir ?? "dist";
        const shellFiles = [
          "manifest.webmanifest",
          "icons/icon.svg",
          ...Object.keys(bundle).filter((file) => file === "index.html" || file.startsWith("assets/")),
        ].sort();
        const workerPath = join(outDir, "sw.js");
        const worker = readFileSync(workerPath, "utf8");
        const hash = createHash("sha256").update(worker);
        const digests: Record<string, string> = {};
        for (const file of shellFiles) {
          const contents = readFileSync(join(outDir, file));
          digests[file] = createHash("sha256").update(contents).digest("hex");
          hash.update(file).update(contents);
        }
        const revision = hash.digest("hex").slice(0, 24);
        writeFileSync(workerPath, worker
          .replace('"__SHELL_REVISION__"', JSON.stringify(revision))
          .replace("/*__SHELL_FILES__*/[]", JSON.stringify(shellFiles))
          .replace("/*__SHELL_DIGESTS__*/{}", JSON.stringify(digests)));
      },
    },
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) {
            return undefined;
          }

          if (id.includes("i18next")) {
            return "i18n-vendor";
          }
          
          return undefined;
        },
      },
    },
  },
});
