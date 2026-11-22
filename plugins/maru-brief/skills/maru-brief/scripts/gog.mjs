import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
/** Always on for briefing reads. The send skill must not reuse this module. */
export const SAFETY = ['--readonly', '--gmail-no-send', '--no-input', '--color=never']

async function gog(args) {
  try {
    const { stdout } = await run(process.env.MARU_GOG_BIN ?? 'gog', [...SAFETY, ...args], {
      maxBuffer: 16 * 1024 * 1024,
      timeout: 90_000,
    })
    return stdout
  } catch (error) {
    const reason = error.killed
      ? 'timed out'
      : error.stderr?.trim().split('\n')[0] || `exit ${error.code}`
    throw new Error(
      `gog ${args.find((arg) => !arg.startsWith('-') && !arg.includes('@')) ?? ''}: ${reason}`,
    )
  }
}

export async function googleAccounts(config) {
  if (config.google.length) return config.google
  const out = await gog(['auth', 'list', '-p'])
  return out
    .split('\n')
    .map((line) => line.split('\t')[0]?.trim())
    .filter(Boolean)
    .map((account) => ({ label: account, account }))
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

export function mailItem(message, { label, account }) {
  return {
    id: `gmail:${account}:${message.id}`,
    source: 'mail',
    account: label,
    title: message.subject ?? '(제목 없음)',
    from: message.from,
    date: message.internalDateIso ?? message.date,
    labels: message.labels ?? [],
    link: `https://mail.google.com/mail/u/${encodeURIComponent(account)}/#all/${message.id}`,
  }
}

export async function calendarEvents({ label, account }, window) {
  const out = await gog([
    '-a',
    account,
    'calendar',
    'events',
    '--all',
    '--all-pages',
    '--from',
    window.from,
    '--to',
    window.to,
    '--timezone',
    window.tz,
    '-j',
    '--results-only',
    '--max',
    '250',
  ])
  return (JSON.parse(out || '[]') ?? [])
    .filter((event) => event.status !== 'cancelled')
    .map((event) => calendarItem(event, label))
}

export async function mailSearch(target, query, max) {
  const out = await gog([
    '-a',
    target.account,
    'gmail',
    'search',
    query,
    '-j',
    '--results-only',
    '--max',
    String(max),
  ])
  return (JSON.parse(out || '[]') ?? []).map((message) => mailItem(message, target))
}
