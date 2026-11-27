import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseEvents, parseMultistatus } from './caldav.mjs'
import { dayWindow, when } from './collect.mjs'
import { parseEnvFile } from './config.mjs'
import {
  calendarEvents,
  calendarItem,
  googleAccounts,
  gwscli,
  mailItem,
  mailSearch,
} from './gwscli.mjs'
import { mark, readSeen, unseen } from './seen.mjs'

const ICS = [
  'BEGIN:VCALENDAR',
  'BEGIN:VEVENT',
  'UID:utc-1',
  'SUMMARY:Standup\\, team',
  'DTSTART:20261115T000000Z',
  'DTEND:20261115T003000Z',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:zoned-1',
  'SUMMARY:Long title that is',
  '  folded',
  'DTSTART;TZID=Asia/Seoul:20261115T090000',
  'LOCATION:Room 1',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:day-1',
  'SUMMARY:Holiday',
  'DTSTART;VALUE=DATE:20261115',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:gone-1',
  'STATUS:CANCELLED',
  'DTSTART:20261115T010000Z',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n')

test('ICS events parse to UTC instants, all-day dates, and skip cancelled ones', () => {
  const events = parseEvents(ICS, 'UTC')
  assert.deepEqual(
    events.map(({ uid, title, start, allDay }) => ({ uid, title, start, allDay })),
    [
      { uid: 'utc-1', title: 'Standup, team', start: '2026-11-15T00:00:00.000Z', allDay: false },
      {
        uid: 'zoned-1',
        title: 'Long title that is folded',
        start: '2026-11-15T00:00:00.000Z',
        allDay: false,
      },
      { uid: 'day-1', title: 'Holiday', start: '2026-11-15', allDay: true },
    ],
  )
})

test('multistatus parsing reads hrefs and calendar data regardless of namespace prefix', () => {
  const xml = `<?xml version="1.0"?><multistatus xmlns="DAV:"><response><href>/123/calendars/home/</href><propstat><prop>
    <displayname>Home</displayname><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype>
    <supported-calendar-component-set xmlns="urn:ietf:params:xml:ns:caldav"><comp name='VEVENT'/><comp name='VTODO'/></supported-calendar-component-set>
    </prop></propstat></response><D:response><D:href>/123/calendars/inbox/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype><C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set>
    <C:calendar-data>BEGIN:VCALENDAR&#13;
END:VCALENDAR</C:calendar-data></D:prop></D:propstat></D:response></multistatus>`
  const [home, inbox] = parseMultistatus(xml)
  assert.equal(home.href, '/123/calendars/home/')
  assert.equal(home.displayName, 'Home')
  assert.equal(home.isCalendar, true)
  assert.equal(home.supportsEvents, true)
  assert.equal(inbox.isCalendar, false)
  assert.equal(inbox.supportsEvents, false)
  assert.equal(inbox.calendarData, 'BEGIN:VCALENDAR\r\nEND:VCALENDAR')
})

test('day window spans local midnight to midnight in the configured zone', () => {
  assert.deepEqual(dayWindow('Asia/Seoul', 1, '2026-11-15'), {
    tz: 'Asia/Seoul',
    date: '2026-11-15',
    from: '2026-11-14T15:00:00Z',
    to: '2026-11-15T15:00:00Z',
  })
  assert.equal(dayWindow('Asia/Seoul', 3, '2026-11-30').to, '2026-12-02T15:00:00Z')
})

test('calendar items get one local time label whatever zone the source used', () => {
  assert.equal(when({ allDay: true, start: '2026-11-15' }, 'Asia/Seoul'), '종일')
  assert.equal(
    when({ start: '2026-11-15T00:00:00Z', end: '2026-11-15T00:30:00Z' }, 'Asia/Seoul'),
    '2026-11-15 09:00–09:30',
  )
  assert.equal(when({ start: '2026-11-15T09:00:00+09:00' }, 'Asia/Seoul'), '2026-11-15 09:00')
})

test('env files allow comments, export prefixes and quotes', () => {
  assert.deepEqual(
    parseEnvFile(
      '# creds\nexport ICLOUD_USER="test@example.com"\nICLOUD_APP_PASSWORD=abcd-efgh\n\nbad line\n',
    ),
    {
      ICLOUD_USER: 'test@example.com',
      ICLOUD_APP_PASSWORD: 'abcd-efgh',
    },
  )
})

test('gwscli records normalize to items with stable ids and links', () => {
  const event = calendarItem(
    {
      id: 'e1',
      iCalUID: 'u1',
      summary: 'Sync',
      start: { dateTime: '2026-11-15T09:00:00+09:00' },
      htmlLink: 'https://calendar.example.com/e1',
    },
    'Work',
  )
  assert.equal(event.id, 'gcal:u1:2026-11-15T09:00:00+09:00')
  assert.equal(event.allDay, false)
  const mail = mailItem(
    {
      id: 't1',
      messages: [
        {
          subject: 'Hi',
          sender: 'test@example.com',
          addressDisplayNames: [{ displayName: 'Test Person', emailAddress: 'test@example.com' }],
          date: '2026-11-15T00:00:00Z',
          labelIds: ['UNREAD'],
        },
      ],
    },
    { label: 'Work', account: 'test@example.com' },
  )
  assert.equal(mail.id, 'gmail:test@example.com:t1')
  assert.equal(mail.from, 'Test Person <test@example.com>')
  assert.deepEqual(mail.labels, ['UNREAD'])
  assert.equal(mail.link, 'https://mail.google.com/mail/u/test%40example.com/#all/t1')
})

test('gwscli runs only read commands with local day bounds and no telemetry', async () => {
  const calls = []
  const runner = async (bin, args, options) => {
    calls.push({ bin, args, telemetry: options.env.GWSCLI_TELEMETRY_ENABLED })
    if (args[0] === 'calendar') {
      return {
        stdout: JSON.stringify({
          events: [
            { id: 'e1', summary: 'Sync', start: { date: '2026-11-15' } },
            { id: 'e2', status: 'cancelled', start: { date: '2026-11-15' } },
          ],
        }),
      }
    }
    return { stdout: JSON.stringify({ threads: [{ id: 't1', messages: [{ subject: 'Hi' }] }] }) }
  }
  const window = dayWindow('Asia/Seoul', 3, '2026-11-15')
  const events = await calendarEvents({ label: 'Work' }, window, runner)
  assert.deepEqual(
    events.map((item) => item.title),
    ['Sync'],
  )
  const mail = await mailSearch(googleAccounts({ google: [] })[0], 'is:unread', 5, runner)
  assert.equal(mail[0].link, 'https://mail.google.com/mail/u/0/#all/t1')
  assert.deepEqual(calls[0].args, [
    'calendar',
    'list_events',
    '--startTime=2026-11-15T00:00:00',
    '--endTime=2026-11-18T00:00:00',
    '--timeZone=Asia/Seoul',
    '--orderBy=startTime',
    '--pageSize=250',
  ])
  assert.deepEqual(calls[1].args, ['gmail', 'search_threads', '--query=is:unread', '--pageSize=5'])
  assert.equal(calls[0].bin, process.env.MARU_GWSCLI_BIN ?? 'gwscli')
  assert.equal(calls[0].telemetry, '0')
  await assert.rejects(gwscli(['gmail', 'send_message', '--to=a@example.com'], runner), /not a read command/)
  assert.equal(calls.length, 2)
})

test('seen state reports only new ids and marking twice records once', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'maru-brief-')), 'nested', 'seen.txt')
  assert.deepEqual(unseen(file, ['a', 'b']), ['a', 'b'])
  assert.equal(mark(file, ['a=first note', 'a', 'flow:42']), 2)
  assert.equal(mark(file, ['a', 'flow:42']), 0)
  assert.deepEqual(unseen(file, ['a', 'b', 'flow:42']), ['b'])
  assert.deepEqual([...readSeen(file)], ['a', 'flow:42'])
  assert.equal(readFileSync(file, 'utf8'), 'a=first note\nflow:42\n')
})
