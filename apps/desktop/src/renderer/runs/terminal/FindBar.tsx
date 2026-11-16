import { useEffect, useRef } from 'react'

export interface FindBarProps {
  readonly query: string
  readonly status: string
  readonly onQueryChange: (query: string) => void
  readonly onNext: () => void
  readonly onPrevious: () => void
  readonly onClose: () => void
}

/** Compact find strip above the terminal screen. Keys stay out of the shell. */
export function FindBar({
  query,
  status,
  onQueryChange,
  onNext,
  onPrevious,
  onClose,
}: FindBarProps) {
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  return (
    <div className="runs-find" role="search" aria-label="Find in terminal">
      <input
        ref={inputRef}
        className="runs-find-input"
        type="search"
        value={query}
        placeholder="Find"
        aria-label="Find in terminal"
        autoCorrect="off"
        autoCapitalize="off"
        spellCheck={false}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            onClose()
            return
          }
          if (event.key === 'Enter') {
            event.preventDefault()
            if (event.shiftKey) onPrevious()
            else onNext()
          }
        }}
      />
      <span className="runs-find-status" aria-live="polite">
        {status}
      </span>
      <button
        type="button"
        className="runs-button"
        aria-label="Previous match"
        onClick={onPrevious}
      >
        ↑
      </button>
      <button type="button" className="runs-button" aria-label="Next match" onClick={onNext}>
        ↓
      </button>
      <button type="button" className="runs-button" aria-label="Close find" onClick={onClose}>
        ×
      </button>
    </div>
  )
}
