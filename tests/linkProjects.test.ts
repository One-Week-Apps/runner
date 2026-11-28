import { describe, expect, it } from "vitest";
import type { AcceptedRepos, AppScreen, CodeHostAccess, FolderPicker, LinkAnswer, LinkRequest, MacLinks, RepoInspection, RepoInspector, ScreenReader } from "../src/adapters/ProjectLinking.js";
import { LinkProjects } from "../src/usecases/LinkProjects.js";

const NOW = "2026-11-27T22:00:00.000Z";
const REQUEST: LinkRequest = { id: "l1", project: "SalsaCoach", createdAt: "2026-11-27T21:59:50.000Z" };

class FakeLinks implements MacLinks {
  answers: { id: string; answer: LinkAnswer }[] = [];
  published: { repo: string; screens: AppScreen[] }[] = [];
  async publishScreens(repo: string, screens: AppScreen[]) { this.published.push({ repo, screens }); }
  constructor(public pending: LinkRequest[] = [REQUEST]) {}
  async pendingLinks() { return this.pending.filter((p) => !this.answers.some((a) => a.id === p.id && a.answer.status !== "asking")); }
  async answerLink(id: string, answer: LinkAnswer) { this.answers.push({ id, answer }); }
  last() { return this.answers.at(-1)?.answer; }
}

function setup({ folder = "/Users/me/Dev/Salsa" as string | null, inspection = { kind: "github", repo: "One-Week-Apps/SalsaCoach-iOS", baseBranch: "main" } as RepoInspection, access = true as boolean | null, accepted = [] as string[] } = {}) {
  const links = new FakeLinks();
  const prompts: string[] = [];
  const picker: FolderPicker = { async choose(prompt) { prompts.push(prompt); return folder; } };
  const inspector: RepoInspector = { async inspect() { return inspection; } };
  const host: CodeHostAccess = { async canAccess() { return access; } };
  const repos: AcceptedRepos & { added: { repo: string; baseBranch: string }[] } = {
    added: [],
    has(repo) { return accepted.includes(repo) || this.added.some((a) => a.repo === repo); },
    async add(repo, baseBranch) { this.added.push({ repo, baseBranch }); },
  };
  const screens: ScreenReader = { async screens() { return [{ name: "MovesListView", root: true }, { name: "PlusMovesView" }]; } };
  const linked: string[] = [];
  const linker = new LinkProjects({ links, picker, inspector, host, repos, screens, now: () => NOW, onLinked: (repo) => linked.push(repo) });
  return { links, prompts, repos, linker, linked };
}

describe("LinkProjects: a project is linked to this Mac by choosing its folder", () => {
  it("asks for the folder on the Mac, finds the GitHub repository and accepts it", async () => {
    const { links, prompts, repos, linker, linked } = setup();

    await linker.tick();

    expect(prompts).toEqual(["Choisis le dossier de ton application SalsaCoach"]);
    expect(links.answers[0]).toEqual({ id: "l1", answer: { status: "asking" } });
    expect(repos.added).toEqual([{ repo: "One-Week-Apps/SalsaCoach-iOS", baseBranch: "main" }]);
    expect(links.last()).toEqual({ status: "linked", repo: "One-Week-Apps/SalsaCoach-iOS", baseBranch: "main" });
    // The workshop will only offer screens that exist.
    expect(links.published).toEqual([{ repo: "One-Week-Apps/SalsaCoach-iOS", screens: [{ name: "MovesListView", root: true }, { name: "PlusMovesView" }] }]);
    // Its screenshots follow, in the background.
    expect(linked).toEqual(["One-Week-Apps/SalsaCoach-iOS"]);
  });

  it("says plainly why it could not link, naming the folder but never its path", async () => {
    const cases: [Parameters<typeof setup>[0], string][] = [
      [{ folder: null }, "Liaison annulée sur ton Mac."],
      [{ inspection: { kind: "not-git" } }, "Le dossier « Salsa » n'est pas suivi par git. Choisis le dossier de ton application qui contient le dossier .git."],
      [{ inspection: { kind: "no-remote" } }, "« Salsa » n'a pas de dépôt distant. Publie-le sur GitHub (un dépôt privé suffit), puis relie-le à nouveau."],
      [{ inspection: { kind: "other-host", host: "gitlab.com" } }, "Le Runner ne travaille qu'avec GitHub pour l'instant ; « Salsa » est sur gitlab.com."],
      [{ access: false }, "Ton Mac n'a pas accès à One-Week-Apps/SalsaCoach-iOS sur GitHub : vérifie que ton compte GitHub sur ce Mac y a accès."],
      [{ access: null }, "Ton Mac n'est pas connecté à GitHub : lance « gh auth login » dans le Terminal, puis relie à nouveau."],
    ];
    for (const [options, message] of cases) {
      const { links, repos, linker } = setup(options);
      await linker.tick();
      expect(links.last()).toEqual({ status: options?.folder === null ? "cancelled" : "failed", message });
      expect(repos.added).toEqual([]);
      expect(JSON.stringify(links.answers)).not.toContain("/Users/me");
    }
  });

  it("a window that cannot open is answered with its cause, not left waiting", async () => {
    const { links, linker } = setup();
    (linker as unknown as { deps: { picker: FolderPicker } }).deps.picker = { async choose() { throw new Error("Not authorized to send Apple events to System Events."); } };

    await linker.tick();

    expect(links.last()).toEqual({ status: "failed", message: "La fenêtre de choix n'a pas pu s'ouvrir sur ton Mac (Not authorized to send Apple events to System Events.)." });
  });

  it("an unexpected failure (GitHub down) is answered too, never left waiting", async () => {
    const { links, linker } = setup();
    (linker as unknown as { deps: { host: CodeHostAccess } }).deps.host = { async canAccess() { throw new Error("GitHub 502"); } };

    await linker.tick();

    expect(links.last()).toEqual({ status: "failed", message: "Liaison impossible sur ton Mac (GitHub 502). Réessaie dans un moment." });
  });

  it("a repository already accepted is linked again without being added twice", async () => {
    const { links, repos, linker } = setup({ accepted: ["One-Week-Apps/SalsaCoach-iOS"] });

    await linker.tick();

    expect(repos.added).toEqual([]);
    expect(links.last()).toEqual({ status: "linked", repo: "One-Week-Apps/SalsaCoach-iOS", baseBranch: "main" });
  });

  it("one window at a time, and an old request no longer opens one", async () => {
    const { links, prompts, linker } = setup();
    links.pending = [{ id: "old", project: "Vieux", createdAt: "2026-11-27T20:00:00.000Z" }, REQUEST];

    await Promise.all([linker.tick(), linker.tick()]);

    expect(links.answers.find((a) => a.id === "old")?.answer).toEqual({ status: "failed", message: "Demande expirée : relie à nouveau depuis Focus." });
    expect(prompts).toEqual(["Choisis le dossier de ton application SalsaCoach"]);
  });
});
