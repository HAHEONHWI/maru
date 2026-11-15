import {
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
} from 'react'
import { MAX_ATTACHMENT_BYTES } from '../../shared/assistant'
import { formatBytes } from './format'
import { Icon } from './icons'

export type ComposerHandle = { addFiles(files: File[]): void; focus(): void }

type Props = {
  ref?: Ref<ComposerHandle>
  agentName: string
  running: boolean
  /** Blocks sending (for example while the Gateway is offline); typing and attaching still work. */
  disabled: boolean
  onSend(text: string, files: File[]): void
  onAbort(): void
}

const MAX_LABEL = formatBytes(MAX_ATTACHMENT_BYTES)

export function Composer({ ref, agentName, running, disabled, onSend, onAbort }: Props) {
  const [text, setText] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  const addFiles = (incoming: File[]) => {
    if (!incoming.length) return
    const tooLarge = incoming.filter((file) => file.size > MAX_ATTACHMENT_BYTES)
    const accepted = incoming.filter((file) => file.size <= MAX_ATTACHMENT_BYTES)
    setError(
      tooLarge.length
        ? `${tooLarge.map((file) => file.name).join(', ')} ${tooLarge.length > 1 ? 'are' : 'is'} over the ${MAX_LABEL} limit.`
        : null,
    )
    if (accepted.length) setFiles((current) => [...current, ...accepted])
  }

  useImperativeHandle(ref, () => ({ addFiles, focus: () => input.current?.focus() }))

  const resize = () => {
    const element = input.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }

  const canSend = !disabled && (text.trim().length > 0 || files.length > 0)

  const send = () => {
    if (!canSend) return
    onSend(text.trim(), files)
    setText('')
    setFiles([])
    setError(null)
    window.requestAnimationFrame(resize)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    send()
  }

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files)
    if (!pasted.length) return
    event.preventDefault()
    addFiles(pasted)
  }

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      {error && (
        <p className="composer-error" role="alert">
          {error}
        </p>
      )}
      <div className="composer-bar">
        {files.length > 0 && (
          <ul className="composer-files" aria-label="Files to send">
            {files.map((file, index) => (
              <li key={`${file.name}-${index}`} className="attachment-chip" data-removable="true">
                <Icon name={file.type.startsWith('image/') ? 'image' : 'file'} size={14} />
                <span className="attachment-name">{file.name}</span>
                <span className="attachment-size">{formatBytes(file.size)}</span>
                <button
                  type="button"
                  className="chip-remove"
                  aria-label={`Remove ${file.name}`}
                  onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
                >
                  <Icon name="close" size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="composer-row">
          <button
            type="button"
            className="icon-button"
            aria-label="Attach files"
            title="Attach files"
            onClick={() => picker.current?.click()}
          >
            <Icon name="plus" size={18} />
          </button>
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            data-testid="composer-file-input"
            onChange={(event) => {
              addFiles(Array.from(event.currentTarget.files ?? []))
              event.currentTarget.value = ''
            }}
          />
          <textarea
            ref={input}
            className="composer-input"
            rows={1}
            value={text}
            placeholder={`Message ${agentName}`}
            aria-label={`Message ${agentName}`}
            autoFocus
            onChange={(event) => {
              setText(event.target.value)
              resize()
            }}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          <button
            type="button"
            className="icon-button"
            aria-label="Voice input (coming soon)"
            title="Voice input (coming soon)"
            disabled
          >
            <Icon name="mic" size={18} />
          </button>
          {running ? (
            <button
              type="button"
              className="send-button"
              data-variant="stop"
              aria-label="Stop"
              title="Stop"
              onClick={onAbort}
            >
              <Icon name="stop" size={16} />
            </button>
          ) : (
            <button
              type="submit"
              className="send-button"
              aria-label="Send"
              title="Send"
              disabled={!canSend}
            >
              <Icon name="arrowUp" size={16} />
            </button>
          )}
        </div>
      </div>
    </form>
  )
}
