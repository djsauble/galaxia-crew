// isMain(import.meta.url): is this module the script node was started with? It compares real file paths, so it
// holds through symlinks (macOS /tmp) and for paths that need URL encoding (spaces, %, non-ASCII), which
// import.meta.url === `file://${process.argv[1]}` does not: that test silently skips the CLI branch there.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function isMain(metaUrl) {
  const arg = process.argv[1];
  if (!arg) return false;
  try {
    return realpathSync(arg) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
