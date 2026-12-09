import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/utils'

const CONTROL_CLASS =
  'nodrag nopan rounded border border-input bg-background px-1.5 text-[11px] text-foreground outline-none transition-colors focus:border-ring placeholder:text-muted-foreground/60'

interface CommitInputProps {
  value: string
  onCommit: (value: string) => void
  className?: string
  placeholder?: string
  title?: string
  multiline?: boolean
}

/**
 * Inline field that keeps a local draft and commits on blur / Enter. Keeping
 * the draft local avoids rebuilding the canvas layout on every keystroke.
 */
export function CommitInput({
  value,
  onCommit,
  className,
  placeholder,
  title,
  multiline = false,
}: CommitInputProps) {
  const [draft, setDraft] = useState(value)
  const editing = useRef(false)
  const cancelled = useRef(false)
  const lastCommitted = useRef<string | null>(null)

  useEffect(() => {
    if (!editing.current) setDraft(value)
  }, [value])

  function commit() {
    editing.current = false
    if (cancelled.current) {
      cancelled.current = false
      return
    }
    // Guard against the blur that follows an Enter commit.
    if (draft === value || lastCommitted.current === draft) return
    lastCommitted.current = draft
    onCommit(draft)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key === 'Backspace' || event.key === 'Delete') {
      // Do not let React Flow interpret these as "delete selected node".
      event.stopPropagation()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      cancelled.current = true
      editing.current = false
      setDraft(value)
      event.currentTarget.blur()
      return
    }
    if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    }
  }

  const shared = {
    value: draft,
    placeholder,
    title,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      setDraft(event.target.value),
    onFocus: () => {
      editing.current = true
      cancelled.current = false
      // Retry a value that failed to commit last time.
      lastCommitted.current = null
    },
    onBlur: commit,
    onKeyDown: handleKeyDown,
    onClick: (event: MouseEvent) => event.stopPropagation(),
    className: cn(CONTROL_CLASS, 'w-full', className),
  }

  if (multiline) {
    return <textarea {...shared} rows={2} className={cn(shared.className, 'resize-none leading-4')} />
  }
  return <input {...shared} className={cn(shared.className, 'h-6')} />
}

export interface EditOption {
  value: string
  label: string
}

interface EditSelectProps {
  value: string
  onCommit: (value: string) => void
  options: EditOption[]
  className?: string
  title?: string
}

export function EditSelect({ value, onCommit, options, className, title }: EditSelectProps) {
  const hasValue = options.some((option) => option.value === value)
  return (
    <select
      className={cn(CONTROL_CLASS, 'nodrag nopan h-6 min-w-0 cursor-pointer', className)}
      value={value}
      title={title}
      onClick={(event) => event.stopPropagation()}
      onChange={(event) => onCommit(event.target.value)}
    >
      {!hasValue && <option value={value}>{value === '' ? '—' : value}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

interface EditToggleProps {
  active: boolean
  onToggle: () => void
  title?: string
  className?: string
  children: ReactNode
}

export function EditToggle({ active, onToggle, title, className, children }: EditToggleProps) {
  return (
    <button
      type="button"
      title={title}
      className={cn(
        'nodrag nopan inline-flex size-5 shrink-0 items-center justify-center rounded border text-[10px] transition-colors',
        active
          ? 'border-purple-400 bg-purple-500/15 text-purple-600 dark:text-purple-400'
          : 'border-border text-muted-foreground hover:bg-muted',
        className,
      )}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
    >
      {children}
    </button>
  )
}
