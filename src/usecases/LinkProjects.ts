import type { AcceptedRepos, CodeHostAccess, FolderPicker, LinkAnswer, LinkRequest, MacLinks, RepoInspector, ScreenReader } from "../adapters/ProjectLinking.js";

/** Past this, nobody is waiting in front of Focus any more: no window pops up out of the blue. */
const REQUEST_LIFETIME_MS = 60 * 60 * 1000;

export interface LinkProjectsDeps {
  links: MacLinks;
  picker: FolderPicker;
  inspector: RepoInspector;
  host: CodeHostAccess;
  repos: AcceptedRepos;
  /** Reads the app's screens for Studio's workshop; without it, the workshop guesses. */
  screens?: ScreenReader;
  /** A newly linked repository: its screens are captured in the background. */
  onLinked?: (repo: string) => void;
  now?: () => string;
  warn?: (message: string, error: unknown) => void;
}

/**
 * Links Focus projects to this Mac, one window at a time. The developer's consent is given on the Mac itself:
 * Studio can ask, only a folder chosen here adds a repository.
 */
export class LinkProjects {
  private busy = false;

  constructor(private readonly deps: LinkProjectsDeps) {}

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      for (const request of await this.deps.links.pendingLinks()) {
        if (this.expired(request)) {
          await this.deps.links.answerLink(request.id, { status: "failed", message: "Demande expirée : relie à nouveau depuis Focus." });
          continue;
        }
        await this.deps.links.answerLink(request.id, { status: "asking" });
        const answer = await this.link(request).catch((error: unknown) =>
          failed(`Liaison impossible sur ton Mac (${error instanceof Error ? error.message : String(error)}). Réessaie dans un moment.`));
        await this.deps.links.answerLink(request.id, answer);
        return; // one window per pass
      }
    } finally {
      this.busy = false;
    }
  }

  private expired(request: LinkRequest): boolean {
    const now = Date.parse(this.deps.now?.() ?? new Date().toISOString());
    return now - Date.parse(request.createdAt) > REQUEST_LIFETIME_MS;
  }

  private async link(request: LinkRequest): Promise<LinkAnswer> {
    let folder: string | null;
    try {
      folder = await this.deps.picker.choose(`Choisis le dossier de ton application ${request.project}`);
    } catch (error) {
      return failed(`La fenêtre de choix n'a pas pu s'ouvrir sur ton Mac (${error instanceof Error ? error.message : String(error)}).`);
    }
    if (folder === null) return { status: "cancelled", message: "Liaison annulée sur ton Mac." };
    const name = folder.replace(/\/+$/, "").split("/").pop() || folder;
    const found = await this.deps.inspector.inspect(folder);
    switch (found.kind) {
      case "not-git":
        return failed(`Le dossier « ${name} » n'est pas suivi par git. Choisis le dossier de ton application qui contient le dossier .git.`);
      case "no-remote":
        return failed(`« ${name} » n'a pas de dépôt distant. Publie-le sur GitHub (un dépôt privé suffit), puis relie-le à nouveau.`);
      case "other-host":
        return failed(`Le Runner ne travaille qu'avec GitHub pour l'instant ; « ${name} » est sur ${found.host}.`);
      case "github": {
        const access = await this.deps.host.canAccess(found.repo);
        if (access === null) return failed("Ton Mac n'est pas connecté à GitHub : lance « gh auth login » dans le Terminal, puis relie à nouveau.");
        if (!access) return failed(`Ton Mac n'a pas accès à ${found.repo} sur GitHub : vérifie que ton compte GitHub sur ce Mac y a accès.`);
        if (!this.deps.repos.has(found.repo)) await this.deps.repos.add(found.repo, found.baseBranch);
        await this.publishScreens(folder, found.repo);
        this.deps.onLinked?.(found.repo);
        return { status: "linked", repo: found.repo, baseBranch: found.baseBranch };
      }
    }
  }

  /** A screen list that cannot be read or sent never fails the link: the workshop simply guesses. */
  private async publishScreens(folder: string, repo: string): Promise<void> {
    if (!this.deps.screens) return;
    try {
      await this.deps.links.publishScreens(repo, await this.deps.screens.screens(folder));
    } catch (error) {
      (this.deps.warn ?? ((m, e) => console.warn(m, e)))(`Screens of ${repo} not published`, error);
    }
  }
}

const failed = (message: string): LinkAnswer => ({ status: "failed", message });
