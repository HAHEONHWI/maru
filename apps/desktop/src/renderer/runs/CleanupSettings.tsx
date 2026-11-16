import * as Switch from '@radix-ui/react-switch'
import { useCallback, useEffect, useState } from 'react'
import type { CleanupItem, CleanupPlan, CleanupSettings } from '../../shared/cleanup'
import { CLEANUP_DEFAULTS } from '../../shared/cleanup'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`
}

function refuseLabel(item: CleanupItem): string {
  switch (item.refuse) {
    case 'dirty-worktree':
      return 'Has uncommitted changes'
    case 'unpushed-commits':
      return 'Has unpushed commits'
    case 'no-upstream':
      return 'No upstream branch'
    case 'running-run':
      return 'Run is still running'
    case 'too-new':
      return 'Younger than the age threshold'
    case 'protected':
      return 'Protected'
    case null:
      return ''
  }
}

export function CleanupSettings() {
  const [settings, setSettings] = useState<CleanupSettings | null>(null)
  const [plan, setPlan] = useState<CleanupPlan | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void window.maru?.cleanup.settings().then((value) => {
      if (live) setSettings(value)
    })
    return () => {
      live = false
    }
  }, [])

  const scan = useCallback(async () => {
    if (!window.maru?.cleanup) return
    setBusy(true)
    setMessage(null)
    try {
      const next = await window.maru.cleanup.scan()
      setPlan(next)
      setSelected(new Set(next.items.filter((item) => item.refuse === null).map((item) => item.id)))
    } catch {
      setMessage('Could not scan for leftovers.')
    } finally {
      setBusy(false)
    }
  }, [])

  async function save(patch: Partial<CleanupSettings>) {
    if (!settings || !window.maru?.cleanup) return
    const next = { ...settings, ...patch }
    setSettings(next)
    try {
      setSettings(await window.maru.cleanup.saveSettings(next))
      setMessage('Saved.')
    } catch {
      setMessage('Could not save cleanup settings.')
    }
  }

  async function apply() {
    if (!plan || !window.maru?.cleanup) return
    setBusy(true)
    setMessage(null)
    try {
      const result = await window.maru.cleanup.apply(plan.scannedAt, [...selected])
      if (!result.ok) setMessage(result.reason)
      else {
        setMessage(`Removed ${result.removed.length} item(s), ${formatBytes(result.bytes)}.`)
        setPlan(null)
        setSelected(new Set())
      }
    } catch {
      setMessage('Could not apply cleanup.')
    } finally {
      setBusy(false)
    }
  }

  if (!window.maru?.cleanup) {
    return <p className="settings-value">Cleanup needs the desktop app.</p>
  }
  if (!settings) return <p className="settings-value">Loading…</p>

  const safeCount = plan?.items.filter((item) => item.refuse === null).length ?? 0

  return (
    <div className="cleanup-settings">
      <section className="settings-group" aria-labelledby="cleanup-rules-title">
        <h4 className="settings-group-title" id="cleanup-rules-title">
          Agent leftovers
        </h4>
        <p className="settings-lede">
          Dry-run first. Maru never deletes dirty or unpushed worktrees, or runs that are still
          working. Confirm before anything is removed.
        </p>
        <div className="settings-row">
          <div className="settings-row-text">
            <label className="settings-row-label" htmlFor="cleanup-age">
              Age threshold
            </label>
            <span className="settings-row-description">
              Finished runs and caches younger than this stay. Default {CLEANUP_DEFAULTS.maxAgeDays}{' '}
              days.
            </span>
          </div>
          <div className="settings-row-control">
            <input
              id="cleanup-age"
              className="runs-settings-field"
              type="number"
              min={1}
              max={3650}
              value={settings.maxAgeDays}
              onChange={(event) => {
                const value = Number(event.target.value)
                if (Number.isInteger(value)) void save({ maxAgeDays: value })
              }}
            />
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-row-label">Auto-clean</span>
            <span className="settings-row-description">
              After the age gate, remove safe items when reclaimable size is at least{' '}
              {formatBytes(settings.autoMinBytes)}.
            </span>
          </div>
          <div className="settings-row-control">
            <Switch.Root
              className="switch"
              checked={settings.autoEnabled}
              onCheckedChange={(autoEnabled) => void save({ autoEnabled })}
              aria-label="Enable scheduled auto-clean"
            >
              <Switch.Thumb className="switch-thumb" />
            </Switch.Root>
          </div>
        </div>
      </section>

      <section className="settings-group" aria-labelledby="cleanup-scan-title">
        <h4 className="settings-group-title" id="cleanup-scan-title">
          Dry-run
        </h4>
        <div className="cleanup-actions">
          <button type="button" className="runs-button" disabled={busy} onClick={() => void scan()}>
            {busy ? 'Working…' : 'Scan'}
          </button>
          <button
            type="button"
            className="runs-button"
            disabled={busy || !plan || selected.size === 0}
            onClick={() => void apply()}
          >
            Delete selected ({selected.size})
          </button>
        </div>
        {plan && (
          <p className="settings-lede">
            {plan.items.length} item(s). Reclaimable {formatBytes(plan.reclaimableBytes)} · refused{' '}
            {formatBytes(plan.refusedBytes)} · {safeCount} safe to delete.
          </p>
        )}
        {plan && plan.items.length > 0 && (
          <ul className="cleanup-list">
            {plan.items.map((item) => {
              const disabled = item.refuse !== null
              return (
                <li
                  key={item.id}
                  className="cleanup-item"
                  data-refused={disabled ? 'true' : undefined}
                >
                  <div className="cleanup-item-label">
                    <input
                      id={`cleanup-${item.id}`}
                      type="checkbox"
                      checked={selected.has(item.id)}
                      disabled={disabled}
                      onChange={(event) => {
                        setSelected((current) => {
                          const next = new Set(current)
                          if (event.target.checked) next.add(item.id)
                          else next.delete(item.id)
                          return next
                        })
                      }}
                    />
                    <label htmlFor={`cleanup-${item.id}`} className="cleanup-item-text">
                      <span className="cleanup-item-path">
                        {item.kind}: {item.path}
                      </span>
                      <span className="cleanup-item-meta">
                        {formatBytes(item.bytes)} · {item.detail}
                        {item.refuse ? ` · ${refuseLabel(item)}` : ''}
                      </span>
                    </label>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
        {message && <p className="settings-value">{message}</p>}
      </section>
    </div>
  )
}
