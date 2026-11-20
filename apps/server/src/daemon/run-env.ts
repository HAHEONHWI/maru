export function runEnvOf(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (name === "TMUX" || name === "TMUX_PANE" || value === undefined) continue;
    next[name] = value;
  }
  return next;
}
