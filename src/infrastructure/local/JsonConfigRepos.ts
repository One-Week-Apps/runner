import { readFile, writeFile } from "node:fs/promises";
import type { AcceptedRepos } from "../../adapters/ProjectLinking.js";

/**
 * The `repos` of `~/.aitasker/config.json`: a repository added here is written to the file and to the
 * running loop's own list, which reads it on every pass (no restart needed).
 */
export class JsonConfigRepos implements AcceptedRepos {
  constructor(
    private readonly path: string,
    private readonly live: Record<string, { baseBranch: string }>,
  ) {}

  has(repo: string): boolean {
    return repo in this.live;
  }

  async add(repo: string, baseBranch: string): Promise<void> {
    const config = JSON.parse(await readFile(this.path, "utf8")) as { repos?: Record<string, unknown> };
    config.repos = { ...(config.repos ?? {}), [repo]: { baseBranch } };
    await writeFile(this.path, `${JSON.stringify(config, null, 2)}\n`);
    this.live[repo] = { baseBranch };
  }
}
