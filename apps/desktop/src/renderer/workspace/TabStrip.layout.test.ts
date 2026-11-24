import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const desktopRoot = join(here, '../../..')
const nodeRequire = createRequire(join(desktopRoot, 'package.json'))

type LayoutRow = {
  readonly width: number
  readonly spacePx: number
  readonly gapPx: number
  readonly listToNew: number
  readonly closePastList: number
  readonly listScroll: number
  readonly listClient: number
  readonly longTab: number
}

function electronBinary(): string {
  const resolved: unknown = nodeRequire('electron')
  if (typeof resolved !== 'string' || resolved.length === 0) {
    throw new Error('electron did not resolve to a binary path')
  }
  return resolved
}

function fixtureHtml(): string {
  const tokens = pathToFileURL(join(here, '../assistant/tokens.css')).href
  const workspace = pathToFileURL(join(here, 'workspace.css')).href
  const longTitle =
    'Quarterly budget review for the north campus library renovation and the annex reading room schedule'
  return `<!doctype html>
<meta charset="utf-8">
<link rel="stylesheet" href="${tokens}">
<link rel="stylesheet" href="${workspace}">
<style>
  body { margin: 0; }
  .assistant, .assistant *, .assistant *::before, .assistant *::after { box-sizing: border-box; }
  .icon { width: 14px; height: 14px; display: block; }
</style>
<div id="root" class="assistant"></div>
<script>
  const longTitle = ${JSON.stringify(longTitle)}
  function mount(width) {
    const root = document.getElementById('root')
    root.replaceChildren()
    const pane = document.createElement('div')
    pane.style.width = width + 'px'
    pane.innerHTML =
      '<div class="workspace-tab-strip">' +
      '<div class="workspace-tab-list" role="tablist">' +
      '<div class="workspace-tab" data-active="true">' +
      '<button class="workspace-tab-button" type="button"><span class="icon"></span>' +
      '<span class="workspace-tab-title"></span></button>' +
      '<button class="workspace-tab-close" type="button">x</button></div>' +
      '<div class="workspace-tab">' +
      '<button class="workspace-tab-button" type="button"><span class="icon"></span>' +
      '<span class="workspace-tab-title">shell</span></button>' +
      '<button class="workspace-tab-close" type="button">x</button></div>' +
      '</div>' +
      '<button class="workspace-tab-new pane-header-button" type="button">+</button>' +
      '<div class="workspace-tab-actions"><span>Live</span></div>' +
      '</div>'
    pane.querySelector('.workspace-tab-title').textContent = longTitle
    root.appendChild(pane)
  }
  window.measure = (width) => {
    mount(width)
    const strip = document.querySelector('.workspace-tab-strip')
    const list = document.querySelector('.workspace-tab-list')
    const tabs = [...document.querySelectorAll('.workspace-tab')]
    const neu = document.querySelector('.workspace-tab-new')
    const close = tabs[0].querySelector('.workspace-tab-close')
    const last = tabs[tabs.length - 1].getBoundingClientRect()
    const nr = neu.getBoundingClientRect()
    const lr = list.getBoundingClientRect()
    const cr = close.getBoundingClientRect()
    const round = (n) => Math.round(n * 10) / 10
    return {
      width,
      spacePx: parseFloat(getComputedStyle(strip).gap) || 0,
      gapPx: round(nr.left - last.right),
      listToNew: round(nr.left - lr.right),
      closePastList: round(cr.right - lr.right),
      listScroll: list.scrollWidth,
      listClient: list.clientWidth,
      longTab: round(tabs[0].getBoundingClientRect().width),
    }
  }
</script>`
}

function measureLayouts(): readonly LayoutRow[] {
  const dir = mkdtempSync(join(tmpdir(), 'maru-tab-layout-'))
  const htmlPath = join(dir, 'fixture.html')
  const scriptPath = join(dir, 'measure.cjs')
  writeFileSync(htmlPath, fixtureHtml())
  writeFileSync(
    scriptPath,
    `const { app, BrowserWindow } = require('electron')
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 1100,
    height: 220,
    webPreferences: { offscreen: true },
  })
  try {
    await win.loadFile(process.env.TAB_HTML)
    const rows = []
    for (const width of [800, 480, 240]) {
      rows.push(await win.webContents.executeJavaScript('measure(' + width + ')'))
    }
    process.stdout.write('TAB_LAYOUT ' + JSON.stringify(rows) + '\\n')
    app.exit(0)
  } catch (error) {
    process.stderr.write(String(error) + '\\n')
    app.exit(1)
  }
})
`,
  )
  const electron = electronBinary()
  const electronArgs = ['--no-sandbox', '--disable-gpu', scriptPath]
  const headed = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)
  const result = spawnSync(
    headed ? electron : 'xvfb-run',
    headed ? electronArgs : ['-a', electron, ...electronArgs],
    {
      env: { ...process.env, TAB_HTML: htmlPath },
      encoding: 'utf8',
      timeout: 30_000,
    },
  )
  rmSync(dir, { recursive: true, force: true })
  if (result.status !== 0) {
    throw new Error(
      `tab layout render failed (${result.status ?? 'signal'}): ${result.stderr || result.stdout}`,
    )
  }
  const line = result.stdout.split('\n').find((entry) => entry.startsWith('TAB_LAYOUT '))
  if (!line) throw new Error(`tab layout render returned no rows: ${result.stdout}`)
  const parsed: unknown = JSON.parse(line.slice('TAB_LAYOUT '.length))
  if (!Array.isArray(parsed)) throw new Error('tab layout rows were not a list')
  return parsed as LayoutRow[]
}

function rowAt(rows: readonly LayoutRow[], width: number): LayoutRow {
  const row = rows.find((entry) => entry.width === width)
  if (!row) throw new Error(`missing layout at ${width}px`)
  return row
}

describe('tab strip layout', () => {
  it('keeps New tab one strip gap after a long title in a wide and a narrow pane', () => {
    const rows = measureLayouts()
    for (const width of [800, 480]) {
      const row = rowAt(rows, width)
      expect(row.gapPx, `${width}px gap`).toBeCloseTo(row.spacePx, 0)
      expect(row.longTab, `${width}px tab`).toBeLessThanOrEqual(200)
    }
    const tight = rowAt(rows, 240)
    expect(tight.listToNew).toBeCloseTo(tight.spacePx, 0)
    expect(tight.closePastList).toBeLessThanOrEqual(1)
    expect(tight.listScroll).toBeGreaterThan(tight.listClient)
  }, 30_000)
})
