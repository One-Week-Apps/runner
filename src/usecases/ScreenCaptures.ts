import { randomUUID } from "node:crypto";
import type { ScreenCaptureAgent } from "../adapters/ComputeAgentClient.js";
import type { AppImages, CapturesResult, ScreenLabeler } from "../adapters/ScreenCaptures.js";

/** What the task loop is doing: captures only run when it is `idle`. */
export type Activity = "idle" | "running" | "waiting";

/** A capture run is a bonus for the workshop: past this many screenshots, the rest is not sent. */
const MAX_CAPTURES = 80;

export interface ScreenCapturesDeps {
  agent: ScreenCaptureAgent;
  images: AppImages;
  labeler: ScreenLabeler;
  activity: () => Promise<Activity>;
  repos: () => Record<string, { cloneUrl: string; baseBranch: string }>;
  callbackBaseUrl: string;
  fetchImage: (url: string) => Promise<Uint8Array>;
  newId?: () => string;
  warn?: (message: string, error?: unknown) => void;
}

/**
 * The app's screens as they are today, for the workshop's draft: its existing UI tests, run once after the
 * project is linked. Never in the way: only when no task runs or waits, cancelled as soon as one arrives,
 * and a crash or the time limit only ends the step with the screens already taken (no retry loop).
 */
export class ScreenCaptures {
  private wanted: string[] = [];
  private current: { jobId: string; repo: string } | null = null;

  constructor(private readonly deps: ScreenCapturesDeps) {}

  want(repo: string): void {
    if (this.current?.repo !== repo && !this.wanted.includes(repo)) this.wanted.push(repo);
  }

  /** The task loop must not start a task while the simulator is taken: the next tick cancels the captures first. */
  busy(): boolean {
    return this.current !== null;
  }

  async tick(): Promise<void> {
    const activity = await this.deps.activity();
    if (this.current) {
      if (activity === "idle") return;
      const { jobId, repo } = this.current;
      this.current = null;
      this.wanted.unshift(repo);
      await this.deps.agent.cancelCaptures(jobId).catch((error: unknown) => this.warn(`Screen captures ${jobId} not cancelled`, error));
      return;
    }
    if (activity !== "idle") return;
    const repo = this.wanted.shift();
    const config = repo ? this.deps.repos()[repo] : undefined;
    if (!repo || !config) return;
    const jobId = (this.deps.newId ?? randomUUID)();
    this.current = { jobId, repo };
    try {
      await this.deps.agent.triggerCaptures({
        jobId, repo, cloneUrl: config.cloneUrl, baseBranch: config.baseBranch,
        callbackUrl: `${this.deps.callbackBaseUrl}/api/captures/${jobId}/callback`,
      });
    } catch (error) {
      this.current = null;
      this.warn(`Screen captures of ${repo} not started`, error);
    }
  }

  async onResult(jobId: string, result: CapturesResult): Promise<void> {
    if (this.current?.jobId !== jobId) return;
    const { repo } = this.current;
    this.current = null;
    if (result.error) this.warn(`Screens of ${repo} partly taken: ${result.error}`);
    const captures: { imageUrl: string; scenario: string; step: string; voiceOver: string[] }[] = [];
    for (const node of result.nodes.filter((n) => n.screenshotUrl).slice(0, MAX_CAPTURES)) {
      const scenario = node.scenario || "screens";
      try {
        const imageUrl = await this.deps.images.publishAppImage(repo, `${scenario}/${node.nodeId}.png`, await this.deps.fetchImage(node.screenshotUrl!));
        captures.push({ imageUrl, scenario, step: node.nodeId, voiceOver: node.voiceOver ?? [] });
      } catch (error) {
        this.warn(`Screenshot ${node.nodeId} of ${repo} not published`, error);
      }
    }
    if (captures.length === 0) return;
    await this.deps.labeler.labelScreens({ repo, captures }).catch((error: unknown) => this.warn(`Screens of ${repo} not labelled`, error));
  }

  private warn(message: string, error?: unknown): void {
    (this.deps.warn ?? ((m, e) => console.warn(m, e ?? "")))(message, error);
  }
}
