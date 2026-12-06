import { insideLaunchdJob, LAUNCHD_LABEL, SERVICE_MARKER } from "../service/marker.js";

export function runEnvOf(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (name === "TMUX" || name === "TMUX_PANE" || value === undefined) continue;
    next[name] = value;
  }
  if (insideLaunchdJob(env)) next[SERVICE_MARKER] = LAUNCHD_LABEL;
  return next;
}
