import type { CodeHostAccess } from "../adapters/ProjectLinking.js";

/** Asks GitHub, with this Mac's account, whether the repository is visible: the Runner will clone and merge it. */
export class GitHubRepoAccess implements CodeHostAccess {
  constructor(
    private readonly token: string | null,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async canAccess(repo: string): Promise<boolean | null> {
    if (!this.token) return null;
    const res = await this.fetchImpl(`https://api.github.com/repos/${repo}`, {
      headers: { Authorization: `Bearer ${this.token}`, Accept: "application/vnd.github+json", "User-Agent": "one-week-apps-runner" },
    });
    if (res.ok) return true;
    if ([401, 403, 404].includes(res.status)) return false;
    throw new Error(`GitHub ${res.status}`);
  }
}
