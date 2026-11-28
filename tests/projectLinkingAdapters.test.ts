import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GitRepoInspector } from "../src/infrastructure/local/GitRepoInspector.js";
import { JsonConfigRepos } from "../src/infrastructure/local/JsonConfigRepos.js";
import { OsascriptFolderPicker } from "../src/infrastructure/local/OsascriptFolderPicker.js";
import { SwiftScreenReader } from "../src/infrastructure/local/SwiftScreenReader.js";
import { GitHubRepoAccess } from "../src/infrastructure/GitHubRepoAccess.js";

// A CI machine has no git identity: the test repositories bring their own.
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Runner Tests", "-c", "user.email=tests@example.com", ...args], { cwd, stdio: "pipe" });

function repo(remote?: string, head = "main") {
  const dir = mkdtempSync(join(tmpdir(), "link-"));
  git(dir, "init", "-q", "-b", "work");
  if (remote) {
    git(dir, "remote", "add", "origin", remote);
    git(dir, "commit", "-q", "--allow-empty", "-m", "start");
    git(dir, "update-ref", `refs/remotes/origin/${head}`, "HEAD");
    git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${head}`);
  }
  return dir;
}

describe("GitRepoInspector: what the chosen folder holds", () => {
  const inspector = new GitRepoInspector();

  it("finds the GitHub repository and its default branch, from https or ssh, even from a subfolder", async () => {
    expect(await inspector.inspect(repo("https://github.com/One-Week-Apps/SalsaCoach-iOS.git", "main")))
      .toEqual({ kind: "github", repo: "One-Week-Apps/SalsaCoach-iOS", baseBranch: "main" });
    const ssh = repo("git@github.com:One-Week-Apps/EscapeFromBlindness.git", "master");
    mkdirSync(join(ssh, "App", "Sources"), { recursive: true });
    expect(await inspector.inspect(join(ssh, "App", "Sources")))
      .toEqual({ kind: "github", repo: "One-Week-Apps/EscapeFromBlindness", baseBranch: "master" });
  });

  it("asks the remote for its default branch when git never saw it, not the branch being worked on", async () => {
    const bare = mkdtempSync(join(tmpdir(), "origin-"));
    git(bare, "init", "-q", "--bare", "-b", "trunk");
    const seed = mkdtempSync(join(tmpdir(), "seed-"));
    git(seed, "init", "-q", "-b", "trunk");
    git(seed, "commit", "-q", "--allow-empty", "-m", "start");
    git(seed, "push", "-q", bare, "trunk");
    const work = mkdtempSync(join(tmpdir(), "work-"));
    git(work, "init", "-q", "-b", "feature/plus");
    git(work, "remote", "add", "origin", "https://github.com/One-Week-Apps/SalsaCoach-iOS.git");
    // The GitHub address points to the local bare repository, as a real clone would reach GitHub.
    git(work, "config", `url.${bare}.insteadOf`, "https://github.com/One-Week-Apps/SalsaCoach-iOS.git");

    expect(await inspector.inspect(work)).toEqual({ kind: "github", repo: "One-Week-Apps/SalsaCoach-iOS", baseBranch: "trunk" });
  });

  it("tells a folder without git, a repository without remote and one hosted elsewhere apart", async () => {
    expect(await inspector.inspect(mkdtempSync(join(tmpdir(), "plain-")))).toEqual({ kind: "not-git" });
    expect(await inspector.inspect(repo())).toEqual({ kind: "no-remote" });
    expect(await inspector.inspect(repo("git@gitlab.com:me/app.git"))).toEqual({ kind: "other-host", host: "gitlab.com" });
  });
});

describe("JsonConfigRepos: the repositories this Mac accepts", () => {
  it("adds a repository to the config file and to the running loop at once, keeping the rest", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "cfg-")), "config.json");
    writeFileSync(path, JSON.stringify({ tracker: "studio", label: "aitasker", repos: { "a/EFB": { baseBranch: "master", merge: "pr" } }, studio: { apiKey: "k" } }));
    const live: Record<string, { baseBranch: string }> = { "a/EFB": { baseBranch: "master" } };
    const repos = new JsonConfigRepos(path, live);

    await repos.add("a/Salsa", "main");

    expect(repos.has("a/Salsa")).toBe(true);
    expect(live["a/Salsa"]).toEqual({ baseBranch: "main" });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
      tracker: "studio", label: "aitasker", studio: { apiKey: "k" },
      repos: { "a/EFB": { baseBranch: "master", merge: "pr" }, "a/Salsa": { baseBranch: "main" } },
    });
  });
});

describe("GitHubRepoAccess: can this Mac's GitHub account read the repository", () => {
  it("true when GitHub shows it, false when hidden, null without a GitHub account", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: String(url).endsWith("/Secret") ? 404 : 200 });
    }) as unknown as typeof fetch;

    expect(await new GitHubRepoAccess("tok", fetchImpl).canAccess("a/Salsa")).toBe(true);
    expect(await new GitHubRepoAccess("tok", fetchImpl).canAccess("a/Secret")).toBe(false);
    expect(await new GitHubRepoAccess(null, fetchImpl).canAccess("a/Salsa")).toBeNull();
    expect(calls).toEqual(["https://api.github.com/repos/a/Salsa", "https://api.github.com/repos/a/Secret"]);
  });
});

describe("OsascriptFolderPicker: the macOS window", () => {
  it("returns the chosen path, null when closed, and the cause otherwise", async () => {
    const scripts: string[][] = [];
    const run = (result: { stdout?: string; error?: string }) => async (args: string[]) => {
      scripts.push(args);
      if (result.error) throw Object.assign(new Error(result.error), { stderr: result.error });
      return result.stdout ?? "";
    };

    expect(await new OsascriptFolderPicker(run({ stdout: "/Users/me/Dev/Salsa/\n" })).choose("Choisis « Salsa »")).toBe("/Users/me/Dev/Salsa/");
    expect(await new OsascriptFolderPicker(run({ error: "execution error: User canceled. (-128)" })).choose("x")).toBeNull();
    await expect(new OsascriptFolderPicker(run({ error: "Not authorized to send Apple events to System Events. (-1743)" })).choose("x"))
      .rejects.toThrow("Not authorized to send Apple events to System Events. (-1743)");
    // The prompt reaches the script as an argument, never pasted into its code.
    expect(scripts[0].at(-1)).toBe("Choisis « Salsa »");
    expect(scripts[0].join(" ")).not.toContain("Choisis « Salsa » with");
    // No other application is driven: macOS asks for no permission, like a file picker on the web.
    expect(scripts[0].join(" ")).not.toMatch(/tell application/);
  });
});

describe("SwiftScreenReader: the app's screens, read in its code", () => {
  function app(files: Record<string, string>) {
    const dir = repo("https://github.com/a/App.git");
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(dir, path, ".."), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
    return dir;
  }

  it("lists SwiftUI screens and UIKit view controllers, the one opened at launch first, tests and small views left out", async () => {
    const dir = app({
      "App/SalsaCoachApp.swift": "@main struct SalsaCoachApp: App {\n var body: some Scene { WindowGroup {\n MovesListView(model: model)\n } }\n}",
      "App/Views/MovesListView.swift": "struct MovesListView: View { }\nstruct MoveRow: View { }",
      "App/Views/PlusSectionViews.swift": "struct PlusMovesView: View { }\nstruct NewBadge: View { }",
      "App/Scenes/SettingsScreen.swift": "struct SettingsScreen: View { }",
      "App/Legacy/LevelViewController.swift": "final class LevelViewController: UIViewController { }",
      "AppUITests/FakeView.swift": "struct FakeView: View { }",
      "Pods/Lib/LibView.swift": "struct LibView: View { }",
    });

    expect(await new SwiftScreenReader().screens(dir)).toEqual([
      { name: "MovesListView", root: true },
      { name: "LevelViewController" },
      { name: "PlusMovesView" },
      { name: "SettingsScreen" },
    ]);
  });

  it("a UIKit root set in code is the screen opened at launch; no Swift at all gives no screens", async () => {
    const dir = app({
      "App/SceneDelegate.swift": "window.rootViewController = UINavigationController(rootViewController: HomeViewController())",
      "App/HomeViewController.swift": "class HomeViewController: UIViewController {}",
      "App/LevelViewController.swift": "class LevelViewController: LevelBaseViewController {}",
    });
    expect(await new SwiftScreenReader().screens(dir)).toEqual([{ name: "HomeViewController", root: true }, { name: "LevelViewController" }]);
    expect(await new SwiftScreenReader().screens(mkdtempSync(join(tmpdir(), "empty-")))).toEqual([]);
  });
});
