import { memo, useState } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { ChevronDown, ChevronRight, EyeOff } from 'lucide-react'
import type { ParsedPath } from '@/lib/openapi-parser'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const METHOD_COLORS: Record<string, string> = {
  GET: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-700',
  POST: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-700',
  PUT: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-700',
  PATCH: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-700',
  DELETE: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-300 dark:border-red-700',
  OPTIONS: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
  HEAD: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
}

type PathNodeData = {
  path: ParsedPath
  schemaMap: Record<string, unknown>
}

function PathNode({ data, selected }: NodeProps) {
  const { path } = data as unknown as PathNodeData
  const [collapsed, setCollapsed] = useState(false)
  const methodColor = METHOD_COLORS[path.method] ?? 'bg-slate-500/10 text-slate-600'

  const hasResponses = path.responseRefs.length > 0
  const hasBody = !!path.requestBodyRef

  return (
    <div
      className={cn(
        'bg-card border rounded-xl shadow-md text-sm overflow-hidden transition-shadow',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-border',
      )}
    >
      {/* Target handle — left side, aligned with method/path */}
      <Handle
        type="target"
        position={Position.Left}
        id="target"
        className="!bg-green-500 !border-2 !border-background !w-3 !h-3"
        style={{ top: 28 }}
      />

      {/* Header */}
      <div className="bg-muted/50 px-3 py-2.5 flex items-start gap-2 border-b border-border">
        <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 shrink-0 font-bold', methodColor)}>
          {path.method}
        </Badge>
        <span className="font-mono text-[11px] text-foreground truncate flex-1 leading-tight pt-0.5">
          {path.path}
        </span>
        <button
          className="hover:bg-muted rounded p-0.5 text-muted-foreground hover:text-foreground transition-colors shrink-0"
          onClick={(e) => {
            e.stopPropagation()
            window.dispatchEvent(
              new CustomEvent('hide-schema', { detail: path.id }),
            )
          }}
          title="Hide this endpoint"
        >
          <EyeOff size={14} />
        </button>
      </div>

      {/* Summary */}
      {path.summary && (
        <div className="px-3 pt-2 text-[11px] text-muted-foreground leading-relaxed">
          {path.summary}
        </div>
      )}

      {/* Request body */}
      {hasBody && (
        <div className="px-3 pt-2 pb-1 relative">
          <div className="flex items-center gap-2 text-[11px]">
            <span className="font-medium text-muted-foreground text-[10px]">Body:</span>
            <Badge
              variant="outline"
              className="text-[10px] px-1.5 py-0 bg-green-500/10 text-green-600 dark:text-green-400 border-green-300 dark:border-green-700 cursor-pointer hover:bg-green-500/20"
              onClick={(e) => {
                e.stopPropagation()
                window.dispatchEvent(
                  new CustomEvent('focus-schema', { detail: path.requestBodyRef }),
                )
              }}
            >
              {path.requestBodyRef}
            </Badge>
            <Handle
              type="source"
              position={Position.Right}
              id="source-body"
              className="!bg-green-500 !border-2 !border-background !w-3 !h-3"
              style={{ right: -6, top: '50%' }}
            />
          </div>
        </div>
      )}

      {/* Responses */}
      {hasResponses && (
        <div className="px-2 py-1">
          <button
            className="flex items-center gap-1 w-full text-left text-[11px] font-medium text-muted-foreground hover:text-foreground py-1 px-1 rounded transition-colors"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            Responses ({path.responseRefs.length})
          </button>

          {!collapsed && (
            <div className="space-y-0.5 mt-0.5">
              {path.responseRefs.map((resp) => (
                <div
                  key={resp.status}
                  className="relative flex items-center gap-2 px-2 py-1 rounded hover:bg-muted/50 transition-colors text-[11px]"
                >
                  <Badge
                    variant="secondary"
                    className={cn(
                      'text-[9px] px-1 py-0 shrink-0 font-bold',
                      resp.status.startsWith('2') && 'bg-emerald-500/10 text-emerald-600',
                      resp.status.startsWith('3') && 'bg-blue-500/10 text-blue-600',
                      resp.status.startsWith('4') && 'bg-amber-500/10 text-amber-600',
                      resp.status.startsWith('5') && 'bg-red-500/10 text-red-600',
                    )}
                  >
                    {resp.status}
                  </Badge>
                  {resp.ref ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] px-1.5 py-0 bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-700 cursor-pointer hover:bg-blue-500/20"
                      onClick={(e) => {
                        e.stopPropagation()
                        window.dispatchEvent(
                          new CustomEvent('focus-schema', { detail: resp.ref }),
                        )
                      }}
                    >
                      {resp.ref}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground font-mono">{resp.type}</span>
                  )}

                  {resp.ref && (
                    <Handle
                      type="source"
                      position={Position.Right}
                      id={`source-${resp.status}`}
                      className="!bg-blue-500 !border-2 !border-background !w-3 !h-3"
                      style={{ right: -6, top: '50%' }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tags */}
      {path.tags && path.tags.length > 0 && (
        <div className="px-3 pb-2 flex flex-wrap gap-1">
          {path.tags.map((tag) => (
            <Badge key={tag} variant="secondary" className="text-[9px] px-1.5 py-0">
              {tag}
            </Badge>
          ))}
        </div>
      )}
    </div>
  )
}

export default memo(PathNode)
