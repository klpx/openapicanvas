import { useEffect, useMemo, useRef } from 'react'
import CodeMirror, { type ReactCodeMirrorRef } from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import { json } from '@codemirror/lang-json'
import { yaml } from '@codemirror/lang-yaml'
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
  width: number
  value: string
  format: SpecFormat
  filePath: string | null
  dirty: boolean
  saving: boolean
  validationError: string | null
  saveError: string | null
  saveNotice: string | null
  diskChanged: boolean
  /** Scroll to and select a range (used by "Show raw"). */
  reveal?: { start: number; end: number; nonce: number } | null
  onChange: (value: string) => void
  onSave: () => void
  onOverwrite: () => void
  onReload: () => void
  onFormat: () => void
  onClose: () => void
}

export default function SpecEditor({
  width,
  value,
  format,
  filePath,
  dirty,
  saving,
  validationError,
  saveError,
  saveNotice,
  diskChanged,
  reveal,
  onChange,
  onSave,
  onOverwrite,
  onReload,
  onFormat,
  onClose,
}: SpecEditorProps) {
  const editorRef = useRef<ReactCodeMirrorRef>(null)
  const fileName = filePath?.split('/').pop() ?? 'spec'
  const canSave = dirty && !validationError && !saving

  const extensions = useMemo(
    () => [format === 'yaml' ? yaml() : json()],
    [format],
  )

  const theme = useMemo(
    () =>
      EditorView.theme({
        '&': {
          height: '100%',
          fontSize: '12px',
          backgroundColor: 'transparent',
        },
        '&.cm-focused': { outline: 'none' },
        '.cm-scroller': {
          fontFamily:
            'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          lineHeight: '1.6',
        },
        '.cm-gutters': {
          backgroundColor: 'transparent',
          borderRight: '1px solid var(--border)',
          color: 'var(--muted-foreground)',
        },
        '.cm-activeLine': {
          backgroundColor:
            'color-mix(in oklch, var(--muted) 55%, transparent)',
        },
        '.cm-activeLineGutter': { backgroundColor: 'transparent' },
      }),
    [],
  )

  // Reveal a definition requested by "Show raw" in a schema node.
  useEffect(() => {
    if (!reveal) return
    let frame = 0
    let attempts = 0
    const apply = () => {
      const view = editorRef.current?.view
      if (!view) {
        if (attempts++ < 20) frame = requestAnimationFrame(apply)
        return
      }
      view.focus()
      view.dispatch({
        selection: { anchor: reveal.start, head: reveal.end },
        effects: EditorView.scrollIntoView(reveal.start, { y: 'center' }),
      })
    }
    frame = requestAnimationFrame(apply)
    return () => cancelAnimationFrame(frame)
  }, [reveal])

  return (
    <aside
      className="flex h-full min-w-[320px] shrink-0 flex-col bg-card"
      style={{ width, maxWidth: 'calc(100vw - 420px)' }}
    >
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
      <div className="min-h-0 flex-1 overflow-hidden bg-background">
        <CodeMirror
          ref={editorRef}
          value={value}
          height="100%"
          extensions={extensions}
          theme={theme}
          basicSetup={{
            lineNumbers: true,
            foldGutter: false,
            highlightActiveLine: true,
            highlightActiveLineGutter: true,
            autocompletion: false,
            searchKeymap: true,
          }}
          onChange={onChange}
          aria-label="OpenAPI spec"
        />
      </div>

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
