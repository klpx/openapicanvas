import { useCallback, useEffect, useRef, useState } from 'react'
import { Upload, Search, Eye, EyeOff, FileJson, Route, Loader2, Pencil, FileCode2 } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { cn } from '@/lib/utils'
import type { ParsedOpenApi, ParsedSchema, ParsedPath } from '@/lib/openapi-parser'

interface SidebarProps {
  onFileLoaded: (text: string, fileName: string) => void
  onLoadUrl: (url: string) => void
  spec: ParsedOpenApi | null
  specUrl: string | null
  sourceKind: 'mounted' | 'url' | 'file' | null
  sourcePath: string | null
  editorOpen: boolean
  onToggleEditor: () => void
  canvasEditMode: boolean
  onToggleCanvasEdit: () => void
  hiddenNodes: Set<string>
  onToggleHidden: (id: string) => void
  searchQuery: string
  onSearchChange: (query: string) => void
  loading: boolean
  error: string | null
}

const METHOD_COLORS: Record<string, string> = {
  GET: 'bg-emerald-500/10 text-emerald-600',
  POST: 'bg-blue-500/10 text-blue-600',
  PUT: 'bg-amber-500/10 text-amber-600',
  PATCH: 'bg-orange-500/10 text-orange-600',
  DELETE: 'bg-red-500/10 text-red-600',
}

export default function Sidebar({
  onFileLoaded,
  onLoadUrl,
  spec,
  specUrl,
  sourceKind,
  sourcePath,
  editorOpen,
  onToggleEditor,
  canvasEditMode,
  onToggleCanvasEdit,
  hiddenNodes,
  onToggleHidden,
  searchQuery,
  onSearchChange,
  loading,
  error,
}: SidebarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState<string | null>(null)
  const [urlInput, setUrlInput] = useState(specUrl ?? 'https://tonapi.io/v2/openapi.yml')
  const [tab, setTab] = useState<'schemas' | 'paths'>('schemas')

  const handleFile = useCallback(
    (file: File) => {
      setFileError(null)
      const reader = new FileReader()
      reader.onload = (e) => {
        const text = e.target?.result
        if (typeof text !== 'string') {
          setFileError('Failed to read file')
          return
        }
        // Parsing and error reporting live in App so every load path behaves
        // the same way.
        onFileLoaded(text, file.name)
      }
      reader.onerror = () => setFileError('Failed to read file')
      reader.readAsText(file)
    },
    [onFileLoaded],
  )

  const handleLoadUrl = () => {
    const trimmed = urlInput.trim()
    if (!trimmed) return
    onLoadUrl(trimmed)
  }

  // Filter schemas by search
  const filteredSchemas = spec
    ? spec.schemas.filter((s: ParsedSchema) => {
        if (!searchQuery) return true
        const q = searchQuery.toLowerCase()
        if (s.name.toLowerCase().includes(q)) return true
        if (s.description?.toLowerCase().includes(q)) return true
        if (s.properties.some((p) => p.name.toLowerCase().includes(q))) return true
        if (s.refs.some((r) => r.toLowerCase().includes(q))) return true
        return false
      })
    : []

  // Filter paths by search
  const filteredPaths = spec
    ? spec.paths.filter((p: ParsedPath) => {
        if (!searchQuery) return true
        const q = searchQuery.toLowerCase()
        if (p.id.toLowerCase().includes(q)) return true
        if (p.path.toLowerCase().includes(q)) return true
        if (p.method.toLowerCase().includes(q)) return true
        if (p.summary?.toLowerCase().includes(q)) return true
        if (p.tags?.some((t) => t.toLowerCase().includes(q))) return true
        if (p.refs.some((r) => r.toLowerCase().includes(q))) return true
        return false
      })
    : []

  const schemaVisible = spec ? spec.schemas.filter((s) => !hiddenNodes.has(s.name)).length : 0
  const pathVisible = spec ? spec.paths.filter((p) => !hiddenNodes.has(p.id)).length : 0

  // Listen for hide-schema event from nodes
  useEffect(() => {
    function handleHide(e: Event) {
      const name = (e as CustomEvent).detail as string
      onToggleHidden(name)
    }
    window.addEventListener('hide-schema', handleHide)
    return () => window.removeEventListener('hide-schema', handleHide)
  }, [onToggleHidden])

  const showAll = () => {
    if (!spec) return
    const items = tab === 'schemas'
      ? spec.schemas.map((s) => s.name)
      : spec.paths.map((p) => p.id)
    for (const id of items) {
      if (hiddenNodes.has(id)) onToggleHidden(id)
    }
  }

  const hideAll = () => {
    if (!spec) return
    const items = tab === 'schemas'
      ? spec.schemas.map((s) => s.name)
      : spec.paths.map((p) => p.id)
    for (const id of items) {
      if (!hiddenNodes.has(id)) onToggleHidden(id)
    }
  }

  const visibleCount = tab === 'schemas' ? schemaVisible : pathVisible
  const totalCount = spec ? (tab === 'schemas' ? spec.schemas.length : spec.paths.length) : 0

  return (
    <aside className="w-72 border-r border-border bg-card flex flex-col h-full shrink-0">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border">
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <FileJson size={16} className="text-purple-500" />
          OpenAPI Canvas
        </h2>
        {spec && (
          <p className="text-[10px] text-muted-foreground mt-0.5">
            {spec.title} v{spec.version}
          </p>
        )}
        {sourceKind === 'mounted' && (
          <div className="mt-2 grid grid-cols-2 gap-1">
            <Button
              variant={canvasEditMode ? 'secondary' : 'outline'}
              size="xs"
              className="justify-center text-[10px]"
              onClick={onToggleCanvasEdit}
              title="Edit schemas and operations on the canvas (Ctrl/⌘+Shift+E)"
            >
              <Pencil size={11} />
              Canvas
            </Button>
            <Button
              variant={editorOpen ? 'secondary' : 'outline'}
              size="xs"
              className="justify-center text-[10px]"
              onClick={onToggleEditor}
              title="Edit the mounted spec as text (Ctrl/⌘+E)"
            >
              <FileCode2 size={11} />
              Source
            </Button>
          </div>
        )}
        {canvasEditMode && (
          <p className="mt-1.5 text-[9px] leading-snug text-muted-foreground">
            Click names, types, parameters and response fields on the canvas.
            Save with the bar above the canvas or Ctrl/⌘+S.
          </p>
        )}
      </div>

      {/* Load: URL input + file upload */}
      <div className="px-3 py-3 border-b border-border space-y-2">
        <div className="flex gap-1.5">
          <Input
            placeholder="https://tonapi.io/v2/openapi.yml"
            className="h-8 text-xs flex-1"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleLoadUrl()
            }}
          />
          <Button
            variant="outline"
            size="sm"
            className="text-xs shrink-0"
            onClick={handleLoadUrl}
            disabled={loading || !urlInput.trim()}
          >
            {loading ? <Loader2 size={14} className="animate-spin" /> : 'Load'}
          </Button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.yaml,.yml"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) handleFile(file)
            e.target.value = ''
          }}
        />
        <Button
          variant="ghost"
          size="sm"
          className="w-full text-[10px] text-muted-foreground"
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={12} />
          or upload file
        </Button>
        {(error || fileError) && (
          <p className="text-[10px] text-destructive leading-relaxed">{error ?? fileError}</p>
        )}
        {spec && (
          <p className="text-[10px] text-muted-foreground">
            {spec.schemas.length} schemas, {spec.paths.length} paths
            {sourcePath && (
              <span className="block truncate" title={sourcePath}>
                {sourceKind === 'mounted' ? '● ' : ''}
                {sourcePath}
              </span>
            )}
          </p>
        )}
      </div>

      {/* Search */}
      <div className="px-3 py-2 border-b border-border">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Search..."
            className="pl-8 h-8 text-xs"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </div>
      </div>

      {/* Tabs */}
      {spec && (
        <div className="flex border-b border-border">
          <button
            className={cn(
              'flex-1 py-2 text-xs font-medium border-b-2 transition-colors flex items-center justify-center gap-1.5',
              tab === 'schemas'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setTab('schemas')}
          >
            <FileJson size={12} />
            Schemas
            <span className="text-[9px] text-muted-foreground">({spec.schemas.length})</span>
          </button>
          <button
            className={cn(
              'flex-1 py-2 text-xs font-medium border-b-2 transition-colors flex items-center justify-center gap-1.5',
              tab === 'paths'
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setTab('paths')}
          >
            <Route size={12} />
            Paths
            <span className="text-[9px] text-muted-foreground">({spec.paths.length})</span>
          </button>
        </div>
      )}

      {/* List */}
      <ScrollArea className="flex-1">
        <div className="px-2 py-2">
          {spec && (
            <div className="flex items-center justify-between px-2 mb-2">
              <span className="text-[10px] text-muted-foreground">
                {visibleCount} of {totalCount} visible
              </span>
              <div className="flex gap-1">
                <button
                  className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                  onClick={showAll}
                  title="Show all"
                >
                  <Eye size={13} />
                </button>
                <button
                  className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
                  onClick={hideAll}
                  title="Hide all"
                >
                  <EyeOff size={13} />
                </button>
              </div>
            </div>
          )}

          {!spec && (
            <div className="text-center py-8 text-muted-foreground">
              <p className="text-xs">Upload a spec to see definitions</p>
            </div>
          )}

          {/* Schema list */}
          {spec && tab === 'schemas' &&
            filteredSchemas.map((schema) => {
              const isHidden = hiddenNodes.has(schema.name)
              return (
                <div
                  key={schema.name}
                  className={cn(
                    'flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer group',
                    isHidden ? 'opacity-50' : 'hover:bg-muted',
                  )}
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('focus-schema', { detail: schema.name }),
                    )
                  }}
                >
                  <button
                    className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleHidden(schema.name)
                    }}
                    title={isHidden ? 'Show' : 'Hide'}
                  >
                    {isHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                  <span className={cn('truncate flex-1 font-medium', isHidden && 'line-through')}>
                    {schema.name}
                  </span>
                  <Badge variant="secondary" className="text-[9px] px-1 py-0 shrink-0">
                    {schema.type}
                  </Badge>
                  {schema.refs.length > 0 && (
                    <span className="text-[9px] text-purple-500 shrink-0">
                      →{schema.refs.length}
                    </span>
                  )}
                </div>
              )
            })}

          {/* Path list */}
          {spec && tab === 'paths' &&
            filteredPaths.map((path) => {
              const isHidden = hiddenNodes.has(path.id)
              const mc = METHOD_COLORS[path.method] ?? 'bg-slate-500/10 text-slate-600'
              return (
                <div
                  key={path.id}
                  className={cn(
                    'flex items-center gap-2 px-2 py-1.5 rounded-md text-xs transition-colors cursor-pointer group',
                    isHidden ? 'opacity-50' : 'hover:bg-muted',
                  )}
                  onClick={() => {
                    window.dispatchEvent(
                      new CustomEvent('focus-schema', { detail: path.id }),
                    )
                  }}
                >
                  <button
                    className="shrink-0 text-muted-foreground hover:text-foreground transition-colors"
                    onClick={(e) => {
                      e.stopPropagation()
                      onToggleHidden(path.id)
                    }}
                    title={isHidden ? 'Show' : 'Hide'}
                  >
                    {isHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                  <Badge variant="outline" className={cn('text-[9px] px-1 py-0 shrink-0 font-bold', mc)}>
                    {path.method}
                  </Badge>
                  <span className={cn('truncate flex-1 font-mono text-[11px]', isHidden && 'line-through')}>
                    {path.path}
                  </span>
                  {path.refs.length > 0 && (
                    <span className="text-[9px] text-blue-500 shrink-0">
                      →{path.refs.length}
                    </span>
                  )}
                </div>
              )
            })}

          {spec && searchQuery && tab === 'schemas' && filteredSchemas.length === 0 && (
            <div className="text-center py-4 text-muted-foreground">
              <p className="text-xs">No schemas match "{searchQuery}"</p>
            </div>
          )}
          {spec && searchQuery && tab === 'paths' && filteredPaths.length === 0 && (
            <div className="text-center py-4 text-muted-foreground">
              <p className="text-xs">No paths match "{searchQuery}"</p>
            </div>
          )}
        </div>
      </ScrollArea>

      <Separator />

      {/* Footer */}
      <div className="px-3 py-2">
        <p className="text-[9px] text-muted-foreground">
          Click ref badges to navigate • Use sidebar to hide/show
        </p>
      </div>
    </aside>
  )
}
