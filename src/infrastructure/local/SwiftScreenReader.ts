import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AppScreen, ScreenReader } from "../../adapters/ProjectLinking.js";

/** Folders that hold no screen of the app: dependencies, builds, tests. */
const SKIPPED = /^(\.|Pods$|Carthage$|DerivedData$|build$|node_modules$|.*Tests$)/;
const MAX_FILES = 3000;

const SWIFTUI_SCREEN = /\bstruct\s+(\w+(?:View|Screen))\s*:\s*(?:[\w.]+\s*,\s*)*View\b/g;
const UIKIT_SCREEN = /\bclass\s+(\w+ViewController)\s*:\s*\w+/g;
const SWIFTUI_ROOT = /WindowGroup\s*(?:\([^)]*\))?\s*\{[^}]*?\b(\w+(?:View|Screen))\s*\(/;
const UIKIT_ROOT = /rootViewController\s*[:=]\s*(?:\w+\(\s*rootViewController:\s*)?(\w+ViewController)\s*\(/;

/**
 * The screens declared in an iOS app's Swift code, by convention: SwiftUI views named …View or …Screen,
 * UIKit …ViewController. Read only, never compiled: a hint for the workshop, not a contract.
 */
export class SwiftScreenReader implements ScreenReader {
  async screens(folder: string): Promise<AppScreen[]> {
    const top = await promisify(execFile)("git", ["rev-parse", "--show-toplevel"], { cwd: folder })
      .then(({ stdout }) => stdout.trim()).catch(() => folder);
    const names = new Set<string>();
    let root: string | null = null;
    for (const file of await swiftFiles(top)) {
      const code = await readFile(file, "utf8");
      for (const pattern of [SWIFTUI_SCREEN, UIKIT_SCREEN]) {
        for (const match of code.matchAll(pattern)) names.add(match[1]);
      }
      root ??= SWIFTUI_ROOT.exec(code)?.[1] ?? UIKIT_ROOT.exec(code)?.[1] ?? null;
    }
    const others = [...names].filter((name) => name !== root).sort();
    return [...(root && names.has(root) ? [{ name: root, root: true }] : []), ...others.map((name) => ({ name }))];
  }
}

async function swiftFiles(dir: string, found: string[] = []): Promise<string[]> {
  if (found.length >= MAX_FILES) return found;
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) {
      if (!SKIPPED.test(entry.name)) await swiftFiles(join(dir, entry.name), found);
    } else if (entry.name.endsWith(".swift")) {
      found.push(join(dir, entry.name));
    }
  }
  return found;
}
