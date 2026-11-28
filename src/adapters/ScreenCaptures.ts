/** Where the app's screenshots are hosted, next to its screen list. */
export interface AppImages {
  publishAppImage(repo: string, path: string, bytes: Uint8Array): Promise<string>;
}

export interface LabelScreensRequest {
  repo: string;
  captures: { imageUrl: string; scenario: string; step: string; voiceOver: string[] }[];
}

/** Studio tells which of the app's screens each capture shows, and keeps the latest one per screen. */
export interface ScreenLabeler {
  labelScreens(request: LabelScreensRequest): Promise<void>;
}

/** What the compute agent sends back: the screens already taken, even after a crash or the time limit. */
export interface CapturesResult {
  outcome: "success" | "failure";
  nodes: { nodeId: string; screenshotUrl: string | null; action?: string | null; capturedAt: string; scenario?: string | null; voiceOver?: string[] | null }[];
  error?: string | null;
}
