import { describe, expect, it } from "vitest";
import type { CapturesPayload, ScreenCaptureAgent } from "../src/adapters/ComputeAgentClient.js";
import type { AppImages, LabelScreensRequest, ScreenLabeler } from "../src/adapters/ScreenCaptures.js";
import { ScreenCaptures, type Activity } from "../src/usecases/ScreenCaptures.js";

const SALSA = "One-Week-Apps/SalsaCoach-iOS";

class FakeAgent implements ScreenCaptureAgent {
  started: CapturesPayload[] = [];
  cancelled: string[] = [];
  async triggerCaptures(payload: CapturesPayload): Promise<void> {
    this.started.push(payload);
  }
  async cancelCaptures(jobId: string): Promise<void> {
    this.cancelled.push(jobId);
  }
}

function setup() {
  const agent = new FakeAgent();
  const published: { repo: string; path: string }[] = [];
  const images: AppImages = { async publishAppImage(repo, path) { published.push({ repo, path }); return `https://studio/${path}`; } };
  const labelled: LabelScreensRequest[] = [];
  const labeler: ScreenLabeler = { async labelScreens(request) { labelled.push(request); } };
  const warnings: string[] = [];
  let activity: Activity = "idle";
  let n = 0;
  const captures = new ScreenCaptures({
    agent, images, labeler,
    activity: async () => activity,
    repos: () => ({ [SALSA]: { cloneUrl: "https://github.com/One-Week-Apps/SalsaCoach-iOS.git", baseBranch: "main" } }),
    callbackBaseUrl: "http://127.0.0.1:3939",
    fetchImage: async () => new Uint8Array([1, 2, 3]),
    newId: () => `cap-${++n}`,
    warn: (message) => warnings.push(message),
  });
  return { captures, agent, published, labelled, warnings, setActivity: (a: Activity) => { activity = a; } };
}

const node = (nodeId: string, voiceOver: string[] | null = ["Statistiques"]) => ({
  nodeId, screenshotUrl: `http://mac:8000/screenshots/cap-1/${nodeId}.png`, action: "StatsUITests/testWeek", capturedAt: "now",
  scenario: "StatsUITests", voiceOver,
});

describe("ScreenCaptures: the app's screens, taken in the background without ever holding a task", () => {
  it("a linked app is captured once the Runner is free, from its base branch", async () => {
    const { captures, agent, setActivity } = setup();
    captures.want(SALSA);
    setActivity("running");
    await captures.tick();
    expect(agent.started).toEqual([]);

    setActivity("idle");
    await captures.tick();
    expect(agent.started).toEqual([{
      jobId: "cap-1", repo: SALSA, cloneUrl: "https://github.com/One-Week-Apps/SalsaCoach-iOS.git", baseBranch: "main",
      callbackUrl: "http://127.0.0.1:3939/api/captures/cap-1/callback",
    }]);
    await captures.tick();
    expect(agent.started).toHaveLength(1);
    expect(captures.busy()).toBe(true);
  });

  it("a task that arrives goes first: the captures are cancelled, then taken again once the Runner is free", async () => {
    const { captures, agent, setActivity } = setup();
    captures.want(SALSA);
    await captures.tick();

    setActivity("waiting");
    await captures.tick();
    expect(agent.cancelled).toEqual(["cap-1"]);
    expect(captures.busy()).toBe(false);

    setActivity("idle");
    await captures.tick();
    expect(agent.started.map((p) => p.jobId)).toEqual(["cap-1", "cap-2"]);
  });

  it("the screens taken go to Studio, which tells which screen each one shows", async () => {
    const { captures, published, labelled } = setup();
    captures.want(SALSA);
    await captures.tick();

    await captures.onResult("cap-1", { outcome: "success", nodes: [node("1-week"), { ...node("2-none"), screenshotUrl: null }] });

    expect(published).toEqual([{ repo: SALSA, path: "StatsUITests/1-week.png" }]);
    expect(labelled).toEqual([{ repo: SALSA, captures: [{ imageUrl: "https://studio/StatsUITests/1-week.png", scenario: "StatsUITests", step: "1-week", voiceOver: ["Statistiques"] }] }]);
  });

  it("a crash or the time limit is only noted: the screens already taken still go, and nothing is retried", async () => {
    const { captures, agent, labelled, warnings } = setup();
    captures.want(SALSA);
    await captures.tick();

    await captures.onResult("cap-1", { outcome: "failure", nodes: [node("1-week")], error: "Test runner crashed" });
    await captures.tick();

    expect(labelled).toHaveLength(1);
    expect(warnings).toEqual([`Screens of ${SALSA} partly taken: Test runner crashed`]);
    expect(agent.started).toHaveLength(1);
  });

  it("a result that is no longer awaited (cancelled job) is ignored", async () => {
    const { captures, labelled } = setup();
    await captures.onResult("old", { outcome: "success", nodes: [node("1-week")] });
    expect(labelled).toEqual([]);
  });
});
