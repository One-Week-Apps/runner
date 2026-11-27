import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { FolderPicker } from "../../adapters/ProjectLinking.js";

/** Past this, the window was forgotten: it closes, as if cancelled. */
const WINDOW_TIMEOUT_MS = 10 * 60 * 1000;

// The prompt is passed as an argument (argv), never pasted into the script: no quoting to escape.
// osascript brings itself to the front and shows the window: no other application is driven, so macOS asks
// for no permission (going through System Events did).
const SCRIPT = [
  "on run argv",
  "activate",
  "set chosen to choose folder with prompt (item 1 of argv)",
  "return POSIX path of chosen",
  "end run",
];

type Run = (args: string[]) => Promise<string>;

const osascript: Run = async (args) => (await promisify(execFile)("osascript", args, { timeout: WINDOW_TIMEOUT_MS })).stdout;

/** The macOS "choose a folder" window, opened by the Runner itself: the path comes back to it, and stays on the Mac. */
export class OsascriptFolderPicker implements FolderPicker {
  constructor(private readonly run: Run = osascript) {}

  async choose(prompt: string): Promise<string | null> {
    try {
      const path = (await this.run([...SCRIPT.flatMap((line) => ["-e", line]), prompt])).trim();
      return path || null;
    } catch (error) {
      const failure = error as { stderr?: string; killed?: boolean; message?: string };
      const cause = (failure.stderr || failure.message || "").trim();
      if (failure.killed || /\(-128\)/.test(cause)) return null; // closed, or left open too long
      throw new Error(cause.replace(/^.*execution error:\s*/s, "").replace(/^\d+:\d+:\s*/, "") || "erreur inconnue");
    }
  }
}
