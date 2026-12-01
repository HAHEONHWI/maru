// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  cycleWorkspaceRegion,
  focusPaneContent,
  focusWorkspaceRegion,
  listWorkspaceRegions,
} from './focusPaneContent'

afterEach(() => {
  document.body.innerHTML = ''
})

describe('workspace regions', () => {
  it('lists the sidebar and the workspace', () => {
    expect(listWorkspaceRegions()).toEqual(['sidebar', 'workspace'])
  })

  it('cycles focus across regions with F6 order', () => {
    document.body.innerHTML = `
      <aside class="sidebar"><button type="button" id="side">Agents</button></aside>
      <div class="workspace"><button type="button" id="work">Pane</button></div>
    `
    focusWorkspaceRegion('sidebar')
    expect(document.activeElement?.id).toBe('side')
    expect(cycleWorkspaceRegion()).toBe('workspace')
    expect(document.activeElement?.id).toBe('work')
    expect(cycleWorkspaceRegion()).toBe('sidebar')
    expect(document.activeElement?.id).toBe('side')
  })
})

describe('focusPaneContent browser', () => {
  it('focuses the address on an empty browser pane', () => {
    document.body.innerHTML = `
      <div data-pane-id="b1">
        <section class="workspace-pane">
          <div class="browser-view" tabindex="-1">
            <input class="browser-view-address" aria-label="Address" value="" />
          </div>
        </section>
      </div>
    `
    focusPaneContent('b1', 'browser')
    expect(document.activeElement?.classList.contains('browser-view-address')).toBe(true)
  })

  it('focuses the file guest in an artifact pane', () => {
    document.body.innerHTML = `
      <div data-pane-id="file-1">
        <section class="workspace-pane">
          <div class="browser-view" tabindex="-1" id="view">
            <webview id="guest" tabindex="-1"></webview>
          </div>
        </section>
      </div>
    `
    focusPaneContent('file-1', 'artifact')
    expect(document.activeElement?.id).toBe('guest')
  })

  it('focuses the document filter in an artifact pane', () => {
    document.body.innerHTML = `
      <div data-pane-id="list-1">
        <section class="workspace-pane">
          <input class="documents-search" id="filter" />
        </section>
      </div>
    `
    focusPaneContent('list-1', 'artifact')
    expect(document.activeElement?.id).toBe('filter')
  })

  it('focuses the first new-pane option', () => {
    document.body.innerHTML = `
      <div data-pane-id="n1">
        <section class="workspace-pane">
          <button type="button" class="pane-new-option" id="opt">Chat</button>
        </section>
      </div>
    `
    focusPaneContent('n1', 'new')
    expect(document.activeElement?.id).toBe('opt')
  })
})
