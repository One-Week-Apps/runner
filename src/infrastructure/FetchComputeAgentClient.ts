import type { CapturesPayload, ComputeAgentClient, ScreenCaptureAgent, TriggerJobPayload } from "../adapters/ComputeAgentClient.js";
import { ComputeAgentUnreachableError } from "../adapters/ComputeAgentClient.js";

export class FetchComputeAgentClient implements ComputeAgentClient, ScreenCaptureAgent {
  constructor(private readonly baseUrl: string) {}

  async triggerJob(payload: TriggerJobPayload): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/jobs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new ComputeAgentUnreachableError(`Failed to reach compute agent: ${(err as Error).message}`);
    }

    if (!res.ok) {
      throw new ComputeAgentUnreachableError(`Compute agent responded with status ${res.status}`);
    }
  }

  async triggerCaptures(payload: CapturesPayload): Promise<void> {
    await this.send("POST", "/captures", payload);
  }

  async cancelCaptures(jobId: string): Promise<void> {
    await this.send("DELETE", `/captures/${encodeURIComponent(jobId)}`);
  }

  private async send(method: string, path: string, body?: unknown): Promise<void> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (err) {
      throw new ComputeAgentUnreachableError(`Failed to reach compute agent: ${(err as Error).message}`);
    }
    if (!res.ok) throw new ComputeAgentUnreachableError(`Compute agent responded with status ${res.status}`);
  }
}
