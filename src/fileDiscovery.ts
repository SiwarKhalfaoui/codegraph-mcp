import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const IGNORED_DIR_NAMES = new Set([
  "node_modules",
  ".git",
  "build",
  "dist",
  "out",
  "coverage",
  ".next",
  ".turbo",
]);

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx"];
const IGNORED_SUFFIXES = [".d.ts", ".test.ts", ".test.tsx", ".spec.ts", ".spec.tsx"];

function isSourceFile(fileName: string): boolean {
  if (!SOURCE_EXTENSIONS.some((ext) => fileName.endsWith(ext))) return false;
  if (IGNORED_SUFFIXES.some((suffix) => fileName.endsWith(suffix))) return false;
  return true;
}

/**
 * Recursively walk `rootDir` and return absolute paths of every source file
 * found, skipping noise directories (node_modules, build output, etc.) and
 * test/declaration files (which would otherwise pollute the call graph
 * with test-only call sites).
 */
export function discoverSourceFiles(rootDir: string): string[] {
  const results: string[] = [];

  function walk(dir: string) {
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return; // permission errors, broken symlinks, etc. — skip silently
    }

    for (const entry of entries) {
      const fullPath = join(dir, entry);
      let stat;
      try {
        stat = statSync(fullPath);
      } catch {
        continue;
      }

      if (stat.isDirectory()) {
        if (!IGNORED_DIR_NAMES.has(entry) && !entry.startsWith(".")) {
          walk(fullPath);
        }
      } else if (stat.isFile() && isSourceFile(entry)) {
        results.push(fullPath);
      }
    }
  }

  walk(rootDir);
  return results;
}

export function toRelativePath(rootDir: string, absolutePath: string): string {
  return relative(rootDir, absolutePath).split("\\").join("/"); // normalize Windows path separators
}
