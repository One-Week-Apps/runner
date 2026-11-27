import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { RepoInspection, RepoInspector } from "../../adapters/ProjectLinking.js";

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 15_000 });
  return stdout.trim();
}

/** https://host/owner/name(.git), git@host:owner/name(.git), ssh://git@host/owner/name(.git). */
const REMOTE = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^:/]+)[:/]\/?(.+?)(?:\.git)?\/?$/i;

/** Reads the chosen folder's repository with git alone, without touching it. */
export class GitRepoInspector implements RepoInspector {
  async inspect(folder: string): Promise<RepoInspection> {
    let top: string;
    try {
      top = await git(folder, ["rev-parse", "--show-toplevel"]);
    } catch {
      return { kind: "not-git" };
    }
    const remotes = (await git(top, ["remote"])).split("\n").filter(Boolean);
    if (remotes.length === 0) return { kind: "no-remote" };
    const remote = remotes.includes("origin") ? "origin" : remotes[0];
    // The address as written (get-url would apply the developer's own `insteadOf` rewrites).
    const match = REMOTE.exec(await git(top, ["config", "--get", `remote.${remote}.url`]));
    if (!match) return { kind: "other-host", host: "un hébergeur inconnu" };
    const host = match[1].toLowerCase();
    if (host !== "github.com") return { kind: "other-host", host };
    return { kind: "github", repo: match[2], baseBranch: await defaultBranch(top, remote) };
  }
}

/**
 * The remote's default branch: as git last saw it, otherwise as the remote says now; the branch checked out
 * only as a last resort (it may be a feature branch); otherwise main.
 */
async function defaultBranch(top: string, remote: string): Promise<string> {
  try {
    return (await git(top, ["symbolic-ref", "--short", `refs/remotes/${remote}/HEAD`])).replace(`${remote}/`, "");
  } catch {
    // "ref: refs/heads/main\tHEAD" on the first line.
    const announced = /^ref: refs\/heads\/(\S+)\s+HEAD/m.exec(await git(top, ["ls-remote", "--symref", remote, "HEAD"]).catch(() => ""));
    if (announced) return announced[1];
    try {
      const current = await git(top, ["rev-parse", "--abbrev-ref", "HEAD"]);
      return current && current !== "HEAD" ? current : "main";
    } catch {
      return "main";
    }
  }
}
