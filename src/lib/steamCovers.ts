import type { SteamFolder } from "./steamManifests";

const names = ["library_600x900.jpg", "library_capsule.jpg"];

async function portrait(dir: FileSystemDirectoryHandle) {
  for (const name of names) {
    try {
      const file = await (await dir.getFileHandle(name)).getFile();
      if (file.type === "image/jpeg" && file.size > 0 && file.size <= 1024 * 1024) return file;
    } catch { /* Steam may have only one of the two portrait sizes. */ }
  }
}

// Only inspect the visible App ID. Never recurse through Steam's cache or
// read arbitrary images, icons, owner data or paths into the workspace.
export async function localSteamCover(folder: SteamFolder, appId: number, canceled: () => boolean) {
  const app = await folder.getDirectoryHandle(String(appId));
  const direct = await portrait(app);
  if (direct || canceled()) return direct;
  // TypeScript's DOM declarations omit the directory async iterator.
  const entries = app as FileSystemDirectoryHandle & { values(): AsyncIterable<FileSystemHandle> };
  const versions: string[] = [];
  let count = 0;
  for await (const entry of entries.values()) {
    if (canceled() || ++count > 64) break;
    if (entry.kind === "directory" && /^[a-f0-9]{40}$/i.test(entry.name)) versions.push(entry.name);
  }
  for (const version of versions.sort().slice(0, 16)) {
    if (canceled()) return;
    try {
      const image = await portrait(await app.getDirectoryHandle(version));
      if (image) return image;
    } catch { /* A Steam update can retire a cache entry mid-read. */ }
  }
}
