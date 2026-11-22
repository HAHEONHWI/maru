import { detectAgents } from "../agents/detect.js";
import { engineRunner, type Runner } from "../engines/worker.js";
import type { PrimaryLink } from "./link.js";

export async function reportOwnAgents(link: PrimaryLink, runEnv: NodeJS.ProcessEnv, run?: Runner): Promise<void> {
  if (link.state() !== "connected") return;
  const agents = await detectAgents(run ?? engineRunner(runEnv));
  await link.call("agent.report", { agents });
}
