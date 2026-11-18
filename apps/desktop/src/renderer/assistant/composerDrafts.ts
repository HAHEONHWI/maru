/**
 * Unsent composer text per conversation key (a chat's session key, a new chat's
 * `new:<bot>`, a Worker's `worker:<bot>:<id>`). Kept outside React so a pane
 * close, layout change, remount, or bot switch never loses it, and saved to
 * localStorage (debounced) so it survives a reload. Attachments are not kept.
 */

const STORAGE_KEY = 'maru.composerDrafts.v1'
const MAX_DRAFTS = 100
const SAVE_DELAY_MS = 250

let drafts: Map<string, string> | null = null
let saveTimer: ReturnType<typeof setTimeout> | null = null

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function load(): Map<string, string> {
  if (drafts) return drafts
  drafts = new Map()
  try {
    const raw = storage()?.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === 'string' && value) drafts.set(key, value)
      }
    }
  } catch {
    // A broken or blocked store starts empty.
  }
  return drafts
}

function save(): void {
  saveTimer = null
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(load())))
  } catch {
    // Quota or blocked storage: drafts still live in memory for this session.
  }
}

function scheduleSave(): void {
  if (saveTimer) return
  saveTimer = setTimeout(save, SAVE_DELAY_MS)
}

export const composerDrafts = {
  get(key: string): string {
    return load().get(key) ?? ''
  },
  set(key: string, text: string): void {
    const map = load()
    if ((map.get(key) ?? '') === text) return
    map.delete(key)
    if (text) {
      map.set(key, text)
      // Oldest edited drafts drop first.
      while (map.size > MAX_DRAFTS) {
        const oldest = map.keys().next().value
        if (oldest === undefined) break
        map.delete(oldest)
      }
    }
    scheduleSave()
  },
  /** Write pending changes now (tests; before unload). */
  flush(): void {
    if (saveTimer) clearTimeout(saveTimer)
    save()
  },
  /** Test helper: forget the in-memory copy so the next read loads storage again. */
  reset(): void {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = null
    drafts = null
  },
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    if (saveTimer) composerDrafts.flush()
  })
}
