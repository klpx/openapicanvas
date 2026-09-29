import { useState, useCallback, useEffect, useRef } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { load as yamlLoad } from 'js-yaml'
import Sidebar from '@/components/Sidebar'
import Canvas from '@/components/Canvas'
import { parseOpenApi, type ParsedOpenApi } from '@/lib/openapi-parser'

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

export default function App() {
  const [spec, setSpec] = useState<ParsedOpenApi | null>(null)
  const [specUrl, setSpecUrl] = useState<string | null>(null)
  const [hiddenNodes, setHiddenNodes] = useState<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const initialLoadDone = useRef(false)

  // On mount: auto-load spec from URL param if present
  useEffect(() => {
    if (initialLoadDone.current) return
    initialLoadDone.current = true

    const params = new URLSearchParams(window.location.search)
    const url = params.get('url')
    if (url) {
      loadFromUrl(url, params)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  const loadFromUrl = useCallback(
    async (url: string, existingParams?: URLSearchParams) => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetch(url)
        if (!res.ok) throw new Error(`HTTP ${res.status}: ${res.statusText}`)
        const text = await res.text()

        let doc: Record<string, unknown>
        try {
          doc = JSON.parse(text)
        } catch {
          try {
            doc = yamlLoad(text) as Record<string, unknown>
          } catch {
            throw new Error('Invalid JSON/YAML response')
          }
        }

        if (!doc.openapi && !doc.swagger) {
          throw new Error('Not a valid OpenAPI spec (missing "openapi" or "swagger" field)')
        }

        const parsed = parseOpenApi(doc)
        if (parsed.schemas.length === 0 && parsed.paths.length === 0) {
          throw new Error('No schemas or paths found in spec')
        }

        const allIds = [
          ...parsed.schemas.map((s) => s.name),
          ...parsed.paths.map((p) => p.id),
        ]
        const params =
          existingParams ?? new URLSearchParams(window.location.search)
        const hn = hiddenNodesFromParams(allIds, params)

        setSpec(parsed)
        setHiddenNodes(hn)
        setSearchQuery('')
        setSpecUrl(url)
      } catch (err) {
        setError(
          `Failed to load: ${err instanceof Error ? err.message : 'Unknown error'}`,
        )
      } finally {
        setLoading(false)
      }
    },
    [],
  )

  const handleSpecLoaded = useCallback(
    (parsed: ParsedOpenApi, url?: string) => {
      setSpec(parsed)
      setHiddenNodes(new Set())
      setSearchQuery('')
      setSpecUrl(url ?? null)
      setError(null)
    },
    [],
  )

  const handleLoadUrl = useCallback(
    (url: string) => {
      loadFromUrl(url)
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
            onSpecLoaded={handleSpecLoaded}
            onLoadUrl={handleLoadUrl}
            spec={spec}
            specUrl={specUrl}
            hiddenNodes={hiddenNodes}
            onToggleHidden={handleToggleHidden}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            loading={loading}
            error={error}
          />
          <Canvas spec={spec} hiddenNodes={hiddenNodes} onToggleHidden={handleToggleHidden} />
        </div>
      </ReactFlowProvider>
    </TooltipProvider>
  )
}
