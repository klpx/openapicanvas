import { useRef, type KeyboardEvent } from 'react'
import {
  AlertTriangle,
  AlignLeft,
  Check,
  FileCode2,
  Loader2,
  RotateCcw,
  Save,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { SpecFormat } from '@/lib/spec-text'

export interface SpecEditorProps {
  value: string
  format: SpecFormat
  filePath: string | null
  dirty: boolean
  saving: boolean
  validationError: string | null
  saveError: string | null
  saveNotice: string | null
  diskChanged: boolean
  onChange: (value: string) => void
  onSave: () => void
  onOverwrite: () => void
  onReload: () => void
  onFormat: () => void
  onClose: () => void
}

export default function SpecEditor({
  value,
  format,
  filePath,
  dirty,
  saving,
  validationError,
  saveError,
  saveNotice,
  diskChanged,
  onChange,
  onSave,
  onOverwrite,
  onReload,
  onFormat,
  onClose,
}: SpecEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileName = filePath?.split('/').pop() ?? 'spec'
  const canSave = dirty && !validationError && !saving

  function handleTab(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    const el = event.currentTarget
    const start = el.selectionStart
    const end = el.selectionEnd
    onChange(`${value.slice(0, start)}  ${value.slice(end)}`)
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 2
    })
  }

  return (
    <aside className="flex h-full w-[520px] min-w-[320px] max-w-[58vw] shrink-0 flex-col border-l border-border bg-card">
      {/* Header */}
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <FileCode2 size={15} className="shrink-0 text-purple-500" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold">{fileName}</div>
          <div className="truncate text-[10px] text-muted-foreground" title={filePath ?? undefined}>
            {filePath ?? 'Mounted spec'}
          </div>
        </div>
        <Badge variant="secondary" className="shrink-0 text-[9px] uppercase">
          {format}
        </Badge>
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          title="Close editor"
          aria-label="Close editor"
        >
          <X />
        </Button>
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-1.5 border-b border-border px-3 py-1.5">
        <Button size="sm" onClick={onSave} disabled={!canSave} title="Save (Ctrl/⌘+S)">
          {saving ? <Loader2 className="animate-spin" /> : <Save />}
          Save
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={onReload}
          disabled={saving}
          title="Reload the file from disk"
        >
          <RotateCcw />
          Reload
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onFormat}
          disabled={!!validationError || saving}
          title="Pretty-print the document"
        >
          <AlignLeft />
          Format
        </Button>
        <span
          className={cn(
            'ml-auto truncate text-[10px]',
            dirty ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground',
          )}
        >
          {saving
            ? 'Saving…'
            : dirty
              ? 'Unsaved changes'
              : (saveNotice ?? 'In sync with disk')}
        </span>
      </div>

      {/* External change banner */}
      {diskChanged && (
        <div className="flex items-start gap-2 border-b border-amber-300 bg-amber-500/10 px-3 py-2 text-[11px] leading-relaxed dark:border-amber-700">
          <AlertTriangle size={13} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-amber-700 dark:text-amber-300">
              The file changed on disk.
            </p>
            <div className="mt-1 flex gap-1.5">
              <Button size="xs" variant="outline" onClick={onReload} disabled={saving}>
                Reload from disk
              </Button>
              <Button
                size="xs"
                variant="destructive"
                onClick={onOverwrite}
                disabled={saving || !!validationError}
              >
                Overwrite with mine
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Editor */}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleTab}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className="min-h-0 flex-1 resize-none bg-background p-3 font-mono text-[12px] leading-5 text-foreground outline-none"
        aria-label="OpenAPI spec"
      />

      {/* Status bar */}
      <div className="border-t border-border px-3 py-1.5">
        {validationError ? (
          <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-destructive">
            {validationError}
          </p>
        ) : saveError ? (
          <p className="max-h-24 overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-destructive">
            {saveError}
          </p>
        ) : (
          <p className="flex items-center gap-1 text-[10px] text-muted-foreground">
            <Check size={11} className="shrink-0 text-emerald-500" />
            Valid OpenAPI · Ctrl/⌘+S saves to the mounted file
          </p>
        )}
      </div>
    </aside>
  )
}
