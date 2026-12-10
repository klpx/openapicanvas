import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ReactFlowProvider, type Viewport } from '@xyflow/react'
import { Plus, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TooltipProvider } from '@/components/ui/tooltip'
import Sidebar from '@/components/Sidebar'
import Canvas from '@/components/Canvas'
import SpecEditor from '@/components/SpecEditor'
import { parseOpenApi, type ParsedOpenApi } from '@/lib/openapi-parser'
import { addSchema as addSchemaToDoc } from '@/lib/openapi-editor'
import {
  emptyLayout,
  parseCanvasLayout,
  type CanvasLayout,
} from '@/lib/canvas-layout'
import {
  parseSpecText,
  assertOpenApiDoc,
  formatSpecText,
  serializeDoc,
  type SpecFormat,
} from '@/lib/spec-text'
import { findDefinitionRange, findOperationRange } from '@/lib/source-locate'

type SpecSource = 'mounted' | 'url' | 'file'

interface SpecMeta {
  source: SpecSource
  /** Mounted file path, URL, or uploaded file name. */
  path: string | null
  format: SpecFormat
  mtimeMs: number | null
}

interface MountedSpecResponse {
  path: string
  format: SpecFormat
  content: string
  mtimeMs: number
  error?: string
}

interface SaveSpecResponse {
  ok?: boolean
  path?: string
  format?: SpecFormat
  mtimeMs?: number
  error?: string
}

/** Build URL search params string with minimization. */
function buildSearchParams(
  specUrl: string | null,
  hiddenNodes: Set<string>,
  allIds: string[],
): string {
  const params = new URLSearchParams()

  if (specUrl) {
    params.set('url', specUrl)
  }

  if (allIds.length === 0) return params.toString()

  const total = allIds.length
  const hidden = hiddenNodes.size
  const visible = total - hidden

  if (visible <= hidden) {
    // Fewer items shown → use show= for visible only
    const visibleIds = allIds.filter((id) => !hiddenNodes.has(id))
    for (const id of visibleIds.sort()) {
      params.append('show', id)
    }
  } else {
    // Fewer items hidden → use hide= for hidden only
    for (const id of [...hiddenNodes].sort()) {
      params.append('hide', id)
    }
  }

  return params.toString()
}

/** Compute hiddenNodes from URL params and full ID list. show= takes precedence over hide=. */
function hiddenNodesFromParams(allIds: string[], params: URLSearchParams): Set<string> {
  const showList = params.getAll('show')
  const hideList = params.getAll('hide')

  if (showList.length > 0) {
    // Show takes precedence — everything hidden except listed
    const showSet = new Set(showList)
    return new Set(allIds.filter((id) => !showSet.has(id)))
  }
  if (hideList.length > 0) {
    return new Set(hideList)
  }
  return new Set()
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown error'
}

function clampEditorWidth(value: number): number {
  const max = Math.max(320, Math.min(900, window.innerWidth - 420))
  return Math.min(Math.max(value, 320), max)
}

export default function App() {
  const [spec, setSpec] = useState<ParsedOpenApi | null>(null)
  const [specMeta, setSpecMeta] = useState<SpecMeta | null>(null)
  const [specUrl, setSpecUrl] = useState<string | null>(null)
  const [hiddenNodes, setHiddenNodes] = useState<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Editor state
  const [editorOpen, setEditorOpen] = useState(false)
  const [canvasEditMode, setCanvasEditMode] = useState(false)
  const [editorText, setEditorText] = useState('')
  const [savedText, setSavedText] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saveNotice, setSaveNotice] = useState<string | null>(null)
  const [diskChanged, setDiskChanged] = useState(false)
  const [doc, setDoc] = useState<Record<string, unknown> | null>(null)
  const [sourceReveal, setSourceReveal] = useState<{
    start: number
    end: number
    nonce: number
  } | null>(null)
  const [editorWidth, setEditorWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('openapicanvas.editorWidth'))
      if (Number.isFinite(saved) && saved > 0) return clampEditorWidth(saved)
    } catch {
      // ignore unavailable storage
    }
    return 520
  })
  const [layout, setLayout] = useState<CanvasLayout | null>(null)
  const [restoreViewport, setRestoreViewport] = useState<Viewport | null>(null)
  const [layoutError, setLayoutError] = useState<string | null>(null)

  const initialLoadDone = useRef(false)
  const revealNonce = useRef(0)
  const layoutRef = useRef<CanvasLayout | null>(null)
  const layoutSaveTimer = useRef<number | null>(null)

  useEffect(() => {
    layoutRef.current = layout
  }, [layout])

  useEffect(
    () => () => {
      if (layoutSaveTimer.current !== null) {
        window.clearTimeout(layoutSaveTimer.current)
      }
    },
    [],
  )

  useEffect(() => {
    try {
      localStorage.setItem('openapicanvas.editorWidth', String(editorWidth))
    } catch {
      // ignore unavailable storage
    }
  }, [editorWidth])
  const editorTextRef = useRef('')
  const savedTextRef = useRef('')
  const mtimeRef = useRef<number | null>(null)
  const docRef = useRef<Record<string, unknown> | null>(null)
  const textSyncTimer = useRef<number | null>(null)

  useEffect(() => {
    editorTextRef.current = editorText
  }, [editorText])

  useEffect(() => {
    savedTextRef.current = savedText
  }, [savedText])

  useEffect(() => {
    mtimeRef.current = specMeta?.mtimeMs ?? null
  }, [specMeta])

  useEffect(() => {
    docRef.current = doc
  }, [doc])

  const clearPendingTextSync = useCallback(() => {
    if (textSyncTimer.current !== null) {
      window.clearTimeout(textSyncTimer.current)
      textSyncTimer.current = null
    }
  }, [])

  useEffect(() => clearPendingTextSync, [clearPendingTextSync])

  const mounted = specMeta?.source === 'mounted'
  const dirty = mounted && editorText !== savedText

  /**
   * Parse raw spec text, update the canvas and the editor buffers.
   * Returns the parsed spec, or null when the text is invalid (error is shown
   * in the sidebar).
   */
  const applySpecText = useCallback(
    (
      text: string,
      meta: { source: SpecSource; path: string | null; mtimeMs: number | null },
      options?: {
        params?: URLSearchParams
        preserveView?: boolean
        notice?: string | null
      },
    ): ParsedOpenApi | null => {
      try {
        const { doc: nextDoc, format } = parseSpecText(text)
        assertOpenApiDoc(nextDoc)

        const parsed = parseOpenApi(nextDoc)
        if (parsed.schemas.length === 0 && parsed.paths.length === 0) {
          throw new Error('No schemas or paths found in spec')
        }

        const allIds = [
          ...parsed.schemas.map((s) => s.name),
          ...parsed.paths.map((p) => p.id),
        ]

        clearPendingTextSync()
        setDoc(nextDoc)
        docRef.current = nextDoc
        setSpec(parsed)
        setSpecMeta({ ...meta, format })
        setSavedText(text)
        setEditorText(text)
        editorTextRef.current = text
        savedTextRef.current = text
        setSpecUrl(meta.source === 'url' ? meta.path : null)
        setDiskChanged(false)
        setSaveError(null)
        setSaveNotice(options?.notice ?? null)
        setError(null)
        setSourceReveal(null)

        if (options?.preserveView) {
          setHiddenNodes((prev) => {
            const all = new Set(allIds)
            return new Set([...prev].filter((id) => all.has(id)))
          })
        } else {
          const params =
            options?.params ?? new URLSearchParams(window.location.search)
          setHiddenNodes(hiddenNodesFromParams(allIds, params))
          setSearchQuery('')
        }

        if (meta.source !== 'mounted') {
          setEditorOpen(false)
          setCanvasEditMode(false)
          setLayout(null)
          layoutRef.current = null
          setRestoreViewport(null)
          setLayoutError(null)
        }
        return parsed
      } catch (err) {
        setError(`Failed to load: ${errorMessage(err)}`)
        return null
      }
    },
    [clearPendingTextSync],
  )

  const loadFromUrl = useCallback(
    async (url: string, existingParams?: URLSearchParams) => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
        const text = await res.text()
        applySpecText(
          text,
          { source: 'url', path: url, mtimeMs: null },
          { params: existingParams },
        )
      } catch (err) {
        setError(`Failed to load: ${errorMessage(err)}`)
      } finally {
        setLoading(false)
      }
    },
    [applySpecText],
  )

  const loadMounted = useCallback(
    async (existingParams?: URLSearchParams) => {
      setLoading(true)
      setError(null)
      try {
        const [specRes, layoutRes] = await Promise.all([
          fetch('/api/spec', { headers: { Accept: 'application/json' } }),
          fetch('/api/layout', { headers: { Accept: 'application/json' } }).catch(
            () => null,
          ),
        ])
        const data = (await specRes.json().catch(() => null)) as
          | MountedSpecResponse
          | null
        if (!specRes.ok || !data) {
          throw new Error(data?.error ?? `HTTP ${specRes.status}: ${specRes.statusText}`)
        }

        let parsedLayout: CanvasLayout | null = null
        setLayoutError(null)
        if (layoutRes && layoutRes.ok) {
          const layoutData = (await layoutRes.json().catch(() => null)) as
            | { exists?: boolean; content?: string }
            | null
          if (layoutData?.exists && typeof layoutData.content === 'string') {
            parsedLayout = parseCanvasLayout(layoutData.content)
            if (!parsedLayout) {
              setLayoutError('Could not parse the canvas layout sidecar')
            }
          }
        }
        layoutRef.current = parsedLayout
        setLayout(parsedLayout)
        setRestoreViewport(parsedLayout?.viewport ?? null)

        applySpecText(
          data.content,
          { source: 'mounted', path: data.path, mtimeMs: data.mtimeMs },
          { params: existingParams },
        )
      } catch (err) {
        setError(`Failed to load: ${errorMessage(err)}`)
      } finally {
        setLoading(false)
      }
    },
    [applySpecText],
  )

  // On mount: load ?url= if present, otherwise the mounted spec (server mode).
  useEffect(() => {
    if (initialLoadDone.current) return
    initialLoadDone.current = true

    const params = new URLSearchParams(window.location.search)
    const url = params.get('url')
    if (url) {
      void loadFromUrl(url, params)
      return
    }

    void (async () => {
      try {
        const res = await fetch('/api/health', {
          headers: { Accept: 'application/json' },
        })
        const contentType = res.headers.get('content-type') ?? ''
        // Static hosting serves index.html for unknown routes — that means
        // there is no editing server, so stay on the empty canvas.
        if (!contentType.includes('application/json')) return
        const health = (await res.json()) as { exists?: boolean; specPath?: string }
        if (!health.exists) {
          setError(
            `Spec file not found at ${health.specPath ?? 'SPEC_PATH'}. Mount a spec or set SPEC_PATH.`,
          )
          return
        }
        await loadMounted(params)
      } catch {
        // No server available (static deployment) — start with an empty canvas.
      }
    })()
  }, [loadFromUrl, loadMounted])

  // Sync browser URL when state changes
  const prevSearchRef = useRef('')
  useEffect(() => {
    const allIds = spec
      ? [...spec.schemas.map((s) => s.name), ...spec.paths.map((p) => p.id)]
      : []
    const search = buildSearchParams(specUrl, hiddenNodes, allIds)
    const searchStr = search ? `?${search}` : ''
    if (searchStr !== prevSearchRef.current) {
      prevSearchRef.current = searchStr
      window.history.replaceState(null, '', searchStr || window.location.pathname)
    }
  }, [specUrl, hiddenNodes, spec])

  // Live-reload when the mounted file changes on disk (external editor, other tab).
  useEffect(() => {
    if (!mounted) return
    let source: EventSource | null = null
    try {
      source = new EventSource('/api/spec/events')
    } catch {
      return
    }

    async function onSpecChanged(event: Event) {
      let payload: { mtimeMs?: number }
      try {
        payload = JSON.parse((event as MessageEvent).data) as { mtimeMs?: number }
      } catch {
        return
      }
      if (payload.mtimeMs && payload.mtimeMs === mtimeRef.current) return

      try {
        const res = await fetch('/api/spec', { headers: { Accept: 'application/json' } })
        if (!res.ok) return
        const data = (await res.json()) as MountedSpecResponse

        if (data.content === editorTextRef.current) {
          // Our own save (or identical content): just sync the buffers.
          applySpecText(
            data.content,
            { source: 'mounted', path: data.path, mtimeMs: data.mtimeMs },
            { preserveView: true, notice: 'Saved' },
          )
          return
        }

        if (editorTextRef.current !== savedTextRef.current) {
          // Local unsaved edits — let the user decide.
          setDiskChanged(true)
          return
        }

        applySpecText(
          data.content,
          { source: 'mounted', path: data.path, mtimeMs: data.mtimeMs },
          { preserveView: true, notice: 'Reloaded from disk' },
        )
      } catch {
        // Network hiccup — the next watcher event will retry.
      }
    }

    source.addEventListener('spec-changed', onSpecChanged)
    return () => {
      source?.removeEventListener('spec-changed', onSpecChanged)
      source?.close()
    }
  }, [mounted, applySpecText])

  const editorValidation = useMemo(() => {
    if (!specMeta) return null
    try {
      const { doc } = parseSpecText(editorText, specMeta.format)
      assertOpenApiDoc(doc)
      return null
    } catch (err) {
      return errorMessage(err)
    }
  }, [editorText, specMeta])

  /** Apply a mutated document to the canvas and source editor. */
  const commitDoc = useCallback(
    (nextDoc: Record<string, unknown>) => {
      if (!specMeta || specMeta.source !== 'mounted') return
      clearPendingTextSync()

      const parsed = parseOpenApi(nextDoc)
      if (parsed.schemas.length === 0 && parsed.paths.length === 0) {
        throw new Error('No schemas or paths found in spec')
      }

      const allIds = [
        ...parsed.schemas.map((s) => s.name),
        ...parsed.paths.map((p) => p.id),
      ]
      const text = serializeDoc(nextDoc, specMeta.format)

      setDoc(nextDoc)
      docRef.current = nextDoc
      setSpec(parsed)
      setHiddenNodes((prev) => {
        const all = new Set(allIds)
        return new Set([...prev].filter((id) => all.has(id)))
      })
      setEditorText(text)
      editorTextRef.current = text
      setSaveError(null)
      setSaveNotice(null)
    },
    [specMeta, clearPendingTextSync],
  )

  /** Canvas edits clone the document, run the mutator, then republish it. */
  const applyCanvasEdit = useCallback(
    (mutator: (nextDoc: Record<string, unknown>) => void) => {
      if (!docRef.current || !specMeta) return
      try {
        let base = docRef.current

        // The source editor debounces text -> document sync. If there are
        // valid unsynced edits in the buffer, start from them so they are not
        // lost when a canvas field commits first.
        if (
          editorTextRef.current !== serializeDoc(base, specMeta.format)
        ) {
          try {
            const { doc: parsed } = parseSpecText(
              editorTextRef.current,
              specMeta.format,
            )
            assertOpenApiDoc(parsed)
            base = parsed
          } catch {
            // Invalid source text — fall back to the last valid document.
          }
        }

        const nextDoc = structuredClone(base)
        mutator(nextDoc)
        commitDoc(nextDoc)
      } catch (err) {
        setSaveError(errorMessage(err))
      }
    },
    [commitDoc, specMeta],
  )

  /** Source edits update the canvas live (debounced) while staying in the textarea. */
  const handleEditorTextChange = useCallback(
    (text: string) => {
      setEditorText(text)
      editorTextRef.current = text
      if (!mounted || !specMeta || !docRef.current) return

      clearPendingTextSync()
      textSyncTimer.current = window.setTimeout(() => {
        textSyncTimer.current = null
        if (editorTextRef.current !== text) return
        try {
          const { doc: nextDoc } = parseSpecText(text, specMeta.format)
          assertOpenApiDoc(nextDoc)
          const parsed = parseOpenApi(nextDoc)
          if (parsed.schemas.length === 0 && parsed.paths.length === 0) return

          const allIds = [
            ...parsed.schemas.map((s) => s.name),
            ...parsed.paths.map((p) => p.id),
          ]
          setDoc(nextDoc)
          docRef.current = nextDoc
          setSpec(parsed)
          setHiddenNodes((prev) => {
            const all = new Set(allIds)
            return new Set([...prev].filter((id) => all.has(id)))
          })
        } catch {
          // Invalid text — the editor's validation message covers it.
        }
      }, 300)
    },
    [mounted, specMeta, clearPendingTextSync],
  )

  const handleAddSchema = useCallback(() => {
    if (!docRef.current) return
    try {
      const nextDoc = structuredClone(docRef.current)
      const name = addSchemaToDoc(nextDoc)
      commitDoc(nextDoc)
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('focus-schema', { detail: name }))
      }, 250)
    } catch (err) {
      setSaveError(errorMessage(err))
    }
  }, [commitDoc])

  const saveSpec = useCallback(
    async (options?: { force?: boolean }) => {
      if (!specMeta || specMeta.source !== 'mounted') return
      if (!options?.force && editorValidation) return

      setSaving(true)
      setSaveError(null)
      try {
        const res = await fetch('/api/spec', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            content: editorText,
            mtimeMs: mtimeRef.current,
            force: options?.force ?? false,
          }),
        })
        const data = (await res.json().catch(() => null)) as
          | SaveSpecResponse
          | null

        if (res.status === 409) {
          setDiskChanged(true)
          setSaveError(
            'The file changed on disk. Reload it or overwrite with your version.',
          )
          return
        }
        if (!res.ok || !data) {
          throw new Error(data?.error ?? `HTTP ${res.status}: ${res.statusText}`)
        }

        applySpecText(
          editorText,
          {
            source: 'mounted',
            path: data.path ?? specMeta.path,
            mtimeMs: data.mtimeMs ?? null,
          },
          {
            preserveView: true,
            notice: `Saved at ${new Date().toLocaleTimeString()}`,
          },
        )
      } catch (err) {
        setSaveError(`Failed to save: ${errorMessage(err)}`)
      } finally {
        setSaving(false)
      }
    },
    [specMeta, editorValidation, editorText, applySpecText],
  )

  const reloadFromDisk = useCallback(async () => {
    if (!specMeta || specMeta.source !== 'mounted') return
    if (editorText !== savedText) {
      const confirmed = window.confirm(
        'Discard your unsaved changes and reload the file from disk?',
      )
      if (!confirmed) return
    }
    try {
      const res = await fetch('/api/spec', { headers: { Accept: 'application/json' } })
      const data = (await res.json().catch(() => null)) as MountedSpecResponse | null
      if (!res.ok || !data) {
        throw new Error(data?.error ?? `HTTP ${res.status}: ${res.statusText}`)
      }
      applySpecText(
        data.content,
        { source: 'mounted', path: data.path, mtimeMs: data.mtimeMs },
        { preserveView: true, notice: 'Reloaded from disk' },
      )
    } catch (err) {
      setSaveError(`Failed to reload: ${errorMessage(err)}`)
    }
  }, [specMeta, editorText, savedText, applySpecText])

  const formatEditor = useCallback(() => {
    if (!specMeta) return
    try {
      const formatted = formatSpecText(editorText, specMeta.format)
      setEditorText(formatted)
      editorTextRef.current = formatted
      setSaveError(null)
    } catch (err) {
      setSaveError(`Cannot format: ${errorMessage(err)}`)
    }
  }, [editorText, specMeta])

  const closeEditor = useCallback(() => {
    setEditorOpen(false)
    setSourceReveal(null)
  }, [])

  const revealSchemaInSource = useCallback(
    (schemaName: string) => {
      if (!mounted || !specMeta) return
      const range = findDefinitionRange(
        editorTextRef.current,
        specMeta.format,
        schemaName,
      )
      revealNonce.current += 1
      setEditorOpen(true)
      setSourceReveal({
        start: range?.start ?? 0,
        end: range?.end ?? 0,
        nonce: revealNonce.current,
      })
    },
    [mounted, specMeta],
  )

  const revealOperationInSource = useCallback(
    (pathUrl: string, method: string) => {
      if (!mounted || !specMeta) return
      const range = findOperationRange(
        editorTextRef.current,
        specMeta.format,
        pathUrl,
        method,
      )
      revealNonce.current += 1
      setEditorOpen(true)
      setSourceReveal({
        start: range?.start ?? 0,
        end: range?.end ?? 0,
        nonce: revealNonce.current,
      })
    },
    [mounted, specMeta],
  )

  const startEditorResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      event.preventDefault()
      const startX = event.clientX
      const startWidth = editorWidth
      const previousUserSelect = document.body.style.userSelect
      document.body.style.userSelect = 'none'

      const onMove = (moveEvent: PointerEvent) => {
        setEditorWidth(clampEditorWidth(startWidth + (startX - moveEvent.clientX)))
      }
      const onUp = () => {
        document.body.style.userSelect = previousUserSelect
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
        window.removeEventListener('pointercancel', onUp)
      }

      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    },
    [editorWidth],
  )

  const persistLayout = useCallback(
    async (next: CanvasLayout) => {
      if (!mounted) return
      try {
        const res = await fetch('/api/layout', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ layout: next }),
        })
        if (!res.ok) {
          const data = (await res.json().catch(() => null)) as
            | { error?: string }
            | null
          throw new Error(data?.error ?? `HTTP ${res.status}: ${res.statusText}`)
        }
        setLayoutError(null)
      } catch (err) {
        setLayoutError(`Failed to save canvas layout: ${errorMessage(err)}`)
      }
    },
    [mounted],
  )

  const scheduleLayoutSave = useCallback(
    (next: CanvasLayout) => {
      layoutRef.current = next
      setLayout(next)
      if (!mounted) return
      if (layoutSaveTimer.current !== null) {
        window.clearTimeout(layoutSaveTimer.current)
      }
      layoutSaveTimer.current = window.setTimeout(() => {
        layoutSaveTimer.current = null
        const current = layoutRef.current
        if (current) void persistLayout(current)
      }, 400)
    },
    [mounted, persistLayout],
  )

  const handleNodePositionChange = useCallback(
    (layoutKey: string, position: { x: number; y: number }) => {
      if (!mounted) return
      const current = layoutRef.current ?? emptyLayout()
      scheduleLayoutSave({
        version: 1,
        positions: {
          ...current.positions,
          [layoutKey]: { x: Math.round(position.x), y: Math.round(position.y) },
        },
        viewport: current.viewport,
      })
    },
    [mounted, scheduleLayoutSave],
  )

  const handleViewportChange = useCallback(
    (viewport: Viewport) => {
      if (!mounted) return
      const current = layoutRef.current ?? emptyLayout()
      scheduleLayoutSave({
        version: 1,
        positions: current.positions,
        viewport: {
          x: Math.round(viewport.x * 100) / 100,
          y: Math.round(viewport.y * 100) / 100,
          zoom: Math.round(viewport.zoom * 1000) / 1000,
        },
      })
    },
    [mounted, scheduleLayoutSave],
  )

  const hasSavedLayout =
    mounted &&
    (Object.keys(layout?.positions ?? {}).length > 0 || !!layout?.viewport)

  const resetLayout = useCallback(() => {
    if (!mounted) return
    if (!window.confirm('Reset the saved canvas layout?')) return
    const next = emptyLayout()
    layoutRef.current = next
    setLayout(next)
    setRestoreViewport(null)
    if (layoutSaveTimer.current !== null) {
      window.clearTimeout(layoutSaveTimer.current)
      layoutSaveTimer.current = null
    }
    void persistLayout(next)

    const ids = spec
      ? [
          ...spec.schemas.map((schema) => schema.name),
          ...spec.paths.map((path) => path.id),
        ]
      : []
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('fit-to-nodes', { detail: { nodeIds: ids } }),
      )
    }, 120)
  }, [mounted, persistLayout, spec])

  const toggleEditor = useCallback(() => {
    if (!mounted) return
    if (editorOpen) closeEditor()
    else setEditorOpen(true)
  }, [mounted, editorOpen, closeEditor])

  const toggleCanvasEdit = useCallback(() => {
    if (!mounted) return
    setCanvasEditMode((value) => !value)
  }, [mounted])

  // Keyboard shortcuts: Ctrl/⌘+E toggles the source editor,
  // Ctrl/⌘+Shift+E toggles canvas editing, Ctrl/⌘+S saves.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'e' && mounted) {
        event.preventDefault()
        if (event.shiftKey) toggleCanvasEdit()
        else toggleEditor()
      } else if (key === 's' && mounted) {
        event.preventDefault()
        if (dirty && !editorValidation && !saving) void saveSpec()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    mounted,
    dirty,
    editorValidation,
    saving,
    saveSpec,
    toggleEditor,
    toggleCanvasEdit,
  ])

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  const handleFileLoaded = useCallback(
    (text: string, fileName: string) => {
      applySpecText(text, { source: 'file', path: fileName, mtimeMs: null })
    },
    [applySpecText],
  )

  const handleLoadUrl = useCallback(
    (url: string) => {
      void loadFromUrl(url)
    },
    [loadFromUrl],
  )

  const handleToggleHidden = useCallback((schemaName: string) => {
    setHiddenNodes((prev) => {
      const next = new Set(prev)
      if (next.has(schemaName)) {
        next.delete(schemaName)
      } else {
        next.add(schemaName)
      }
      return next
    })
  }, [])

  return (
    <TooltipProvider>
      <ReactFlowProvider>
        <div className="h-screen w-screen flex overflow-hidden">
          <Sidebar
            onFileLoaded={handleFileLoaded}
            onLoadUrl={handleLoadUrl}
            spec={spec}
            specUrl={specUrl}
            sourceKind={specMeta?.source ?? null}
            sourcePath={specMeta?.path ?? null}
            editorOpen={editorOpen}
            onToggleEditor={toggleEditor}
            canvasEditMode={canvasEditMode}
            onToggleCanvasEdit={toggleCanvasEdit}
            hiddenNodes={hiddenNodes}
            onToggleHidden={handleToggleHidden}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            loading={loading}
            error={error}
          />
          <div className="relative flex-1 min-w-0 h-full">
            <Canvas
              spec={spec}
              hiddenNodes={hiddenNodes}
              onToggleHidden={handleToggleHidden}
              editable={canvasEditMode && mounted}
              editDoc={applyCanvasEdit}
              canRevealSource={mounted}
              onRevealInSource={revealSchemaInSource}
              onRevealOperationInSource={revealOperationInSource}
              positions={layout?.positions}
              restoreViewport={restoreViewport}
              onNodePositionChange={handleNodePositionChange}
              onViewportChange={handleViewportChange}
            />
            {mounted && (canvasEditMode || hasSavedLayout) && (
              <div className="nodrag nopan absolute left-3 top-3 z-10 flex items-center gap-2 rounded-lg border border-border bg-card/95 px-2 py-1.5 shadow-md backdrop-blur">
                {canvasEditMode && (
                  <Button size="xs" variant="outline" onClick={handleAddSchema}>
                    <Plus size={12} />
                    Add schema
                  </Button>
                )}
                {hasSavedLayout && (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={resetLayout}
                    title="Clear saved positions and viewport"
                  >
                    Auto layout
                  </Button>
                )}
              </div>
            )}
            {layoutError && (
              <div className="absolute right-3 top-3 z-10 max-w-[320px] rounded-md border border-destructive/30 bg-destructive/10 px-2 py-1 text-[10px] leading-snug text-destructive shadow-sm">
                {layoutError}
              </div>
            )}
            {mounted && !editorOpen && (dirty || diskChanged || !!saveError) && (
              <div className="nodrag nopan absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-border bg-card/95 px-2.5 py-1.5 text-[11px] shadow-md backdrop-blur">
                {diskChanged ? (
                  <>
                    <span className="font-medium text-amber-600 dark:text-amber-400">
                      File changed on disk
                    </span>
                    <Button size="xs" variant="outline" onClick={() => void reloadFromDisk()}>
                      Reload
                    </Button>
                    <Button
                      size="xs"
                      variant="destructive"
                      onClick={() => void saveSpec({ force: true })}
                      disabled={saving || !!editorValidation}
                    >
                      Overwrite
                    </Button>
                  </>
                ) : (
                  <>
                    <span
                      className={
                        saveError || editorValidation
                          ? 'max-w-[320px] truncate font-medium text-destructive'
                          : 'font-medium text-amber-600 dark:text-amber-400'
                      }
                      title={saveError ?? editorValidation ?? undefined}
                    >
                      {saveError ?? (editorValidation ? 'Invalid spec' : 'Unsaved changes')}
                    </span>
                    <Button
                      size="xs"
                      onClick={() => void saveSpec()}
                      disabled={saving || !!editorValidation || !dirty}
                    >
                      {saving ? 'Saving…' : 'Save'}
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => void reloadFromDisk()}>
                      Discard
                    </Button>
                    {saveError && (
                      <button
                        type="button"
                        className="shrink-0 text-muted-foreground transition-colors hover:text-foreground"
                        onClick={() => setSaveError(null)}
                        title="Dismiss"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
          {editorOpen && mounted && specMeta && (
            <>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize editor"
                className="w-1.5 shrink-0 cursor-col-resize touch-none bg-border/60 transition-colors hover:bg-primary/40"
                title="Drag to resize; double-click to reset"
                onPointerDown={startEditorResize}
                onDoubleClick={() => setEditorWidth(520)}
              />
              <SpecEditor
                width={editorWidth}
                value={editorText}
                format={specMeta.format}
                filePath={specMeta.path}
                dirty={dirty}
                saving={saving}
                validationError={editorValidation}
                saveError={saveError}
                saveNotice={saveNotice}
                diskChanged={diskChanged}
                reveal={sourceReveal}
                onChange={handleEditorTextChange}
                onSave={() => void saveSpec()}
                onOverwrite={() => void saveSpec({ force: true })}
                onReload={() => void reloadFromDisk()}
                onFormat={formatEditor}
                onClose={closeEditor}
              />
            </>
          )}
        </div>
      </ReactFlowProvider>
    </TooltipProvider>
  )
}
