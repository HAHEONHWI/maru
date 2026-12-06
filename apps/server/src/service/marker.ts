export const LAUNCHD_LABEL = "com.maru.server";

/**
 * Set on every process the Maru launchd job starts. macOS rewrites `XPC_SERVICE_NAME`
 * to "0" for the node child of a shell the job runs, so that alone cannot tell an
 * installer run through device exec that it runs inside the job it is about to reload.
 */
export const SERVICE_MARKER = "MARU_SERVICE";

/** True when this process, or a process it descends from, is the Maru launchd job. */
export function insideLaunchdJob(env: NodeJS.ProcessEnv): boolean {
  return env[SERVICE_MARKER] === LAUNCHD_LABEL || env.XPC_SERVICE_NAME === LAUNCHD_LABEL;
}
