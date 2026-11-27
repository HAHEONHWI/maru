import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
export const READ_COMMANDS = new Set(['gmail search_threads', 'calendar list_events'])

export async function gwscli(args, runner = run) {
  const command = args.slice(0, 2).join(' ')
  if (!READ_COMMANDS.has(command)) throw new Error(`gwscli ${command}: not a read command`)
  try {
    const { stdout } = await runner(process.env.MARU_GWSCLI_BIN ?? 'gwscli', args, {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 90_000,
      env: { ...process.env, GWSCLI_TELEMETRY_ENABLED: '0' },
    })
    return stdout
  } catch (error) {
    const reason = error.killed
      ? 'timed out'
      : error.stderr?.trim().split('\n')[0] || `exit ${error.code}`
    throw new Error(`gwscli ${command}: ${reason}`)
  }
}

export function googleAccounts(config) {
  const [first] = config.google
  return [{ label: first?.label ?? 'Google', account: first?.account ?? '' }]
}

export function calendarItem(event, label) {
  const allDay = !event.start?.dateTime
  return {
    id: `gcal:${event.iCalUID ?? event.id}:${event.start?.dateTime ?? event.start?.date}`,
    source: 'calendar',
    account: label,
    title: event.summary ?? '(제목 없음)',
    start: event.start?.dateTime ?? event.start?.date,
    end: event.end?.dateTime ?? event.end?.date,
    allDay,
    location: event.location,
    link: event.htmlLink,
  }
}

export function mailItem(thread, { label, account }) {
  const messages = thread.messages ?? []
  const latest = messages.at(-1) ?? {}
  const box = account ? encodeURIComponent(account) : '0'
  return {
    id: `gmail:${account}:${thread.id}`,
    source: 'mail',
    account: label,
    title: latest.subject ?? '(제목 없음)',
    from: sender(latest),
    date: latest.date,
    labels: latest.labelIds ?? [],
    link: thread.viewUrl ?? `https://mail.google.com/mail/u/${box}/#all/${thread.id}`,
  }
}

function sender(message) {
  const named = (message.addressDisplayNames ?? []).find(
    (entry) => entry.emailAddress === message.sender,
  )
  return named ? `${named.displayName} <${message.sender}>` : message.sender
}

export function localBounds(window) {
  const [y, m, d] = window.date.split('-').map(Number)
  const days = Math.max(1, Math.round((Date.parse(window.to) - Date.parse(window.from)) / 86_400_000))
  const day = (offset) => new Date(Date.UTC(y, m - 1, d + offset)).toISOString().slice(0, 10)
  return { startTime: `${day(0)}T00:00:00`, endTime: `${day(days)}T00:00:00` }
}

export async function calendarEvents({ label }, window, runner) {
  const { startTime, endTime } = localBounds(window)
  const out = await gwscli(
    [
      'calendar',
      'list_events',
      `--startTime=${startTime}`,
      `--endTime=${endTime}`,
      `--timeZone=${window.tz}`,
      '--orderBy=startTime',
      '--pageSize=250',
    ],
    runner,
  )
  const parsed = JSON.parse(out || '{}') ?? {}
  return (parsed.events ?? [])
    .filter((event) => event.status !== 'cancelled')
    .map((event) => calendarItem(event, label))
}

export async function mailSearch(target, query, max, runner) {
  const out = await gwscli(
    ['gmail', 'search_threads', `--query=${query}`, `--pageSize=${max}`],
    runner,
  )
  const parsed = JSON.parse(out || '{}') ?? {}
  return (parsed.threads ?? []).map((thread) => mailItem(thread, target))
}
