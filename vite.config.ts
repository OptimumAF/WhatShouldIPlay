import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { topGamesPayloadSchema } from "./src/contracts/topGamesContract";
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

const commit = buildSha();

export default defineConfig({
  base: "./",
  define: { "import.meta.env.VITE_BUILD_SHA": JSON.stringify(commit) },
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
        // Keep this receipt outside the install shell. It describes exactly
        // which committed data, document and worker Pages must serve together.
        const feedBytes = readFileSync(join(outDir, "data/top-games.json"));
        if (!feedBytes.equals(readFileSync("public/data/top-games.json"))) {
          throw new Error("Build changed the reviewed feed");
        }
        const feed = topGamesPayloadSchema.parse(JSON.parse(feedBytes.toString("utf8")));
        const publication = {
          revision: commit,
          shellRevision: revision,
          sha256: {
            "index.html": digests["index.html"],
            "sw.js": createHash("sha256").update(readFileSync(workerPath)).digest("hex"),
            "data/top-games.json": createHash("sha256").update(feedBytes).digest("hex"),
          },
          generatedAt: feed.generatedAt,
          sources: Object.fromEntries(Object.entries(feed.sources).map(([key, source]) => [
            key, { fetchedAt: source.fetchedAt, attemptedAt: source.attemptedAt, status: source.status, count: source.games.length },
          ])),
        };
        writeFileSync(join(outDir, "publication.json"), JSON.stringify(publication, null, 2) + "\n");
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
