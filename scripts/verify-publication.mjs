import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { setTimeout as pause } from "node:timers/promises";

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// Inspect the ordinary public URLs without a cache-busting query string. The
// expected hash comes from the reviewed Pages artifact, never the same origin.
export async function verifyPublication(base, expectedRevision, expectedManifest, get = fetch) {
  const origin = new URL(base);
  if ((origin.protocol !== "https:" && !(origin.protocol === "http:" && origin.hostname === "127.0.0.1"))
      || origin.username || origin.password || origin.search || origin.hash) {
    throw new Error("Expected an HTTPS publication root or loopback preview");
  }
  if (!origin.pathname.endsWith("/")) origin.pathname += "/";
  if (!/^[0-9a-f]{40}$/.test(expectedRevision) || !/^[0-9a-f]{64}$/.test(expectedManifest)) {
    throw new Error("Missing trusted build revision or manifest digest");
  }

  async function read(path, digest) {
    const response = await get(new URL(path, origin), {
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok || !response.body) throw new Error(`${path} unavailable (HTTP ${response.status})`);
    const buffers = [];
    let size = 0;
    for await (const part of response.body) {
      size += part.byteLength;
      if (size > 1024 * 1024) throw new Error(`${path} exceeds publication limit`);
      buffers.push(part);
    }
    const bytes = Buffer.concat(buffers);
    if (sha256(bytes) !== digest) throw new Error(`Unexpected published bytes for ${path}`);
    return bytes;
  }

  const record = JSON.parse(await read("publication.json", expectedManifest));
  if (record.revision !== expectedRevision) throw new Error("Wrong published revision");
  for (const path of ["index.html", "sw.js", "data/top-games.json"]) {
    await read(path, record.sha256[path]);
  }
  return record;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root, revision, digest] = process.argv.slice(2);
  for (let attempt = 1; ; attempt++) {
    try {
      const record = await verifyPublication(root, revision, digest);
      console.log(JSON.stringify(record, null, 2));
      break;
    } catch (error) {
      if (attempt >= 5) throw error;
      console.warn(`Attempt ${attempt}: ${error.message}. Waiting for Pages propagation.`);
      await pause(15_000);
    }
  }
}
