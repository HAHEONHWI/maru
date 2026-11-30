#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

export function parsePhases(args) {
  return args.map((arg) => {
    const at = arg.indexOf('=')
    if (at <= 0) throw new Error(`phase must be <label>=<regex>: ${arg}`)
    const pattern = arg.slice(at + 1)
    return { label: arg.slice(0, at), pattern: pattern ? new RegExp(pattern) : null }
  })
}

function minutes(ms) {
  const seconds = Math.round(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export function phaseTable(title, marks, end) {
  const rows = marks.map((mark, i) => `| ${mark.label} | ${minutes((marks[i + 1]?.at ?? end) - mark.at)} |`)
  const total = marks.length ? end - marks[0].at : 0
  return [`### ${title}`, '', '| Phase | m:ss |', '|---|---|', ...rows, `| total | ${minutes(total)} |`].join('\n')
}

async function main() {
  const [title, ...args] = process.argv.slice(2)
  if (!title) throw new Error('usage: phase-times.mjs <title> <label>=<regex>...')
  const pending = parsePhases(args)
  const start = Date.now()
  const marks = pending.filter((phase) => !phase.pattern).map((phase) => ({ label: phase.label, at: start }))
  const waiting = pending.filter((phase) => phase.pattern)
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    process.stdout.write(`${line}\n`)
    for (let i = 0; i < waiting.length; i++) {
      if (!waiting[i].pattern.test(line)) continue
      marks.push({ label: waiting[i].label, at: Date.now() })
      waiting.splice(i--, 1)
    }
  }
  const table = phaseTable(title, marks, Date.now())
  process.stdout.write(`${table}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
