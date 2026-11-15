/** Why Maru is not connected to the Gateway. Every code has a headline and a next action. */
export type ProblemCode =
  | 'dns'
  | 'tls'
  | 'timeout'
  | 'unreachable'
  | 'upgrade-rejected'
  | 'access-rejected'
  | 'gateway-auth-failed'
  | 'gateway-refused'
  | 'insecure-url'
  | 'invalid-config'
  | 'app-error'
  | 'identity-unavailable'
  | 'closed'

/** `detail` is the raw cause (error message or close reason), never a secret. */
export type ConnectionProblem = { code: ProblemCode; detail: string }

export const PROBLEMS: Record<ProblemCode, { title: string; action: string }> = {
  dns: {
    title: 'Can’t find the Gateway host.',
    action: 'Check the host name in the Gateway URL and your network or VPN.',
  },
  tls: {
    title: 'The Gateway’s TLS certificate was not accepted.',
    action: 'Check that the URL matches the certificate, and the system clock.',
  },
  timeout: {
    title: 'The Gateway did not answer in time.',
    action: 'Check that the Gateway is running and reachable from this network.',
  },
  unreachable: {
    title: 'Can’t reach the Gateway.',
    action: 'Check that the Gateway is running and that the URL and port are right.',
  },
  'upgrade-rejected': {
    title: 'The server at this URL refused the WebSocket connection.',
    action: 'Check the Gateway URL and the proxy or tunnel in front of the Gateway.',
  },
  'access-rejected': {
    title: 'Cloudflare Access rejected the request.',
    action: 'Check the Access client id and secret in Connection settings.',
  },
  'gateway-auth-failed': {
    title: 'The Gateway rejected the token.',
    action: 'Enter the Gateway token again in Connection settings.',
  },
  'gateway-refused': {
    title: 'The Gateway refused the connection.',
    action: 'Check the Gateway logs for the reason.',
  },
  'insecure-url': {
    title: 'Maru will not send credentials over plain ws:// to a remote host.',
    action: 'Use a wss:// URL for a remote Gateway.',
  },
  'invalid-config': {
    title: 'The Gateway settings are not usable.',
    action: 'Fix the Gateway URL in Connection settings or in MARU_GATEWAY_URL.',
  },
  'app-error': {
    title: 'Maru’s background process did not answer.',
    action: 'Restart Maru. If this repeats, copy diagnostics from Connection settings.',
  },
  'identity-unavailable': {
    title: 'Maru could not set up its device identity.',
    action: 'Copy diagnostics from Connection settings and check the log.',
  },
  closed: {
    title: 'Connection lost.',
    action: 'Maru keeps retrying. Check the Gateway if this lasts.',
  },
}

/** One line for logs, diagnostics, and plain-text surfaces. */
export function describeProblem(problem: ConnectionProblem): string {
  const { title, action } = PROBLEMS[problem.code]
  return `${title} ${action} (${problem.code}: ${problem.detail})`
}
