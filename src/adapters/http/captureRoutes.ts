import type { Express } from "express";
import { z } from "zod";
import type { CapturesResult } from "../ScreenCaptures.js";

export interface CapturesSink {
  onResult(jobId: string, result: CapturesResult): Promise<void>;
}

const resultSchema = z.object({
  outcome: z.enum(["success", "failure"]),
  nodes: z.array(z.object({
    nodeId: z.string(),
    screenshotUrl: z.string().nullable(),
    action: z.string().nullable().optional(),
    capturedAt: z.string(),
    scenario: z.string().nullable().optional(),
    voiceOver: z.array(z.string()).nullable().optional(),
  }).passthrough()),
  error: z.string().max(2000).nullable().optional(),
});

/** The compute agent's answer for the app's screens, taken in the background. */
export function registerCaptureRoutes(app: Express, sink: CapturesSink): void {
  app.post("/api/captures/:jobId/callback", async (req, res) => {
    const parsed = resultSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "validation_failed" });
      return;
    }
    res.status(202).json({ status: "accepted" });
    // Publishing and labelling take a while: the compute agent does not wait for them.
    await sink.onResult(req.params.jobId, parsed.data).catch((error: unknown) => console.warn("Screen captures not processed:", error));
  });
}
