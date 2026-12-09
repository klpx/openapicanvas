import { Fragment, memo, useState } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import { Check, ChevronDown, ChevronRight, EyeOff, Plus, Trash2 } from 'lucide-react'
import type { ParsedPath, PathParam } from '@/lib/openapi-parser'
import { Badge } from '@/components/ui/badge'
import { CommitInput, EditSelect, EditToggle } from '@/components/edit-controls'
import { useSpecEditing } from '@/components/spec-editing'
import { cn } from '@/lib/utils'
import {
  addParameter,
  addResponse,
  deleteOperation,
  deleteParameter,
  deleteResponse,
  moveOperation,
  setRequestBodyRef,
  updateOperation,
  updateParameter,
  updateResponse,
} from '@/lib/openapi-editor'

const METHOD_COLORS: Record<string, string> = {
  GET: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-700',
  POST: 'bg-blue-500/10 text-blue-600 dark:text-blue-400 border-blue-300 dark:border-blue-700',
  PUT: 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-700',
  PATCH: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-300 dark:border-orange-700',
  DELETE: 'bg-red-500/10 text-red-600 dark:text-red-400 border-red-300 dark:border-red-700',
  OPTIONS: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
  HEAD: 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700',
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']
const PARAM_LOCATIONS = ['query', 'path', 'header', 'cookie']
const PRIMITIVE_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array']

/** Render a path with break opportunities after each "/". */
function PathText({ path }: { path: string }) {
  const segments = path.split('/')
  return (
    <>
      {segments.map((segment, index) => (
        <Fragment key={index}>
          {index > 0 && '/'}
          {index > 0 && <wbr />}
          {segment}
        </Fragment>
      ))}
    </>
  )
}

type PathNodeData = {
  path: ParsedPath
  schemaMap: Record<string, unknown>
}

function EditableParamRow({ path, param }: { path: ParsedPath; param: PathParam }) {
  const { editDoc, schemaNames } = useSpecEditing()
  const typeOptions = [
    ...PRIMITIVE_TYPES.map((type) => ({ value: type, label: type })),
    ...schemaNames.map((name) => ({ value: `@${name}`, label: `→ ${name}` })),
  ]
  const typeValue = param.schema.refTarget ? `@${param.schema.refTarget}` : param.schema.type

  return (
    <div className="flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted/50">
      <EditToggle
        active={param.required}
        onToggle={() =>
          editDoc((doc) =>
            updateParameter(doc, path.path, path.method, param.index, {
              required: !param.required,
            }),
          )
        }
        title={param.required ? 'Required parameter' : 'Optional parameter'}
      >
        {param.required ? <Check size={11} /> : null}
      </EditToggle>
      <CommitInput
        value={param.name}
        onCommit={(name) =>
          editDoc((doc) =>
            updateParameter(doc, path.path, path.method, param.index, { name }),
          )
        }
        className="flex-1 font-mono"
        title="Parameter name"
      />
      <EditSelect
        value={param.in}
        options={PARAM_LOCATIONS.map((location) => ({ value: location, label: location }))}
        onCommit={(location) =>
          editDoc((doc) =>
            updateParameter(doc, path.path, path.method, param.index, { in: location }),
          )
        }
        className="w-[68px]"
        title="Parameter location"
      />
      <EditSelect
        value={typeValue}
        options={typeOptions}
        onCommit={(value) =>
          editDoc((doc) => {
            if (value.startsWith('@')) {
              updateParameter(doc, path.path, path.method, param.index, {
                ref: value.slice(1),
              })
            } else {
              updateParameter(doc, path.path, path.method, param.index, {
                ref: null,
                type: value,
              })
            }
          })
        }
        className="w-20"
        title="Parameter type"
      />
      <button
        type="button"
        className="nodrag nopan shrink-0 text-muted-foreground transition-colors hover:text-destructive"
        title="Delete parameter"
        onClick={(event) => {
          event.stopPropagation()
          editDoc((doc) =>
            deleteParameter(doc, path.path, path.method, param.index),
          )
        }}
      >
        <Trash2 size={12} />
      </button>
    </div>
  )
}

function PathNode({ data, selected }: NodeProps) {
  const { path } = data as unknown as PathNodeData
  const {
    enabled: editing,
    editDoc,
    schemaNames,
    canRevealSource,
    revealOperationInSource,
  } = useSpecEditing()
  const [collapsed, setCollapsed] = useState(false)
  const methodColor = METHOD_COLORS[path.method] ?? 'bg-slate-500/10 text-slate-600'

  const hasResponses = path.responseRefs.length > 0
  const hasBody = !!path.requestBodyRef

  const schemaOptions = schemaNames.map((name) => ({ value: name, label: name }))
  const bodyOptions = [{ value: '', label: 'none' }, ...schemaOptions]

  function handleDeleteOperation() {
    if (!window.confirm(`Delete ${path.method} ${path.path}?`)) return
    editDoc((doc) => deleteOperation(doc, path.path, path.method))
  }

  return (
    <div
      className={cn(
        'bg-card border rounded-xl shadow-md text-sm overflow-hidden transition-shadow',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-border',
        editing && !selected && 'border-emerald-500/30 ring-1 ring-emerald-500/10',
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
        {editing ? (
          <>
            <EditSelect
              value={path.method}
              options={METHODS.map((method) => ({ value: method, label: method }))}
              onCommit={(method) =>
                editDoc((doc) =>
                  moveOperation(doc, path.path, path.method, path.path, method),
                )
              }
              className="w-[76px] font-bold"
              title="HTTP method"
            />
            <CommitInput
              value={path.path}
              onCommit={(next) =>
                editDoc((doc) =>
                  moveOperation(doc, path.path, path.method, next, path.method),
                )
              }
              className="flex-1 font-mono"
              title="Path"
            />
            <button
              className="nodrag nopan shrink-0 rounded p-0.5 text-muted-foreground transition-colors hover:text-destructive"
              onClick={(event) => {
                event.stopPropagation()
                handleDeleteOperation()
              }}
              title="Delete operation"
            >
              <Trash2 size={14} />
            </button>
          </>
        ) : (
          <>
            <Badge variant="outline" className={cn('text-[10px] px-1.5 py-0 shrink-0 font-bold', methodColor)}>
              {path.method}
            </Badge>
            <span className="min-w-0 flex-1 whitespace-normal break-words font-mono text-[11px] text-foreground leading-tight pt-0.5">
              <PathText path={path.path} />
            </span>
          </>
        )}
        <button
          className="nodrag nopan hover:bg-muted rounded p-0.5 text-muted-foreground hover:text-foreground transition-colors shrink-0"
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
      {editing ? (
        <div className="px-3 pt-2">
          <CommitInput
            value={path.summary ?? ''}
            onCommit={(summary) =>
              editDoc((doc) =>
                updateOperation(doc, path.path, path.method, { summary }),
              )
            }
            placeholder="Summary"
            title="Operation summary"
          />
        </div>
      ) : (
        path.summary && (
          <div className="px-3 pt-2 text-[11px] text-muted-foreground leading-relaxed">
            {path.summary}
          </div>
        )
      )}

      {/* Parameters (editable, operation-level only) */}
      {editing && (
        <div className="px-2 py-1">
          <div className="flex items-center justify-between px-1 py-1">
            <span className="text-[11px] font-medium text-muted-foreground">
              Parameters ({path.params.length})
            </span>
            <button
              type="button"
              className="nodrag nopan flex items-center gap-0.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
              onClick={(event) => {
                event.stopPropagation()
                editDoc((doc) => addParameter(doc, path.path, path.method))
              }}
            >
              <Plus size={11} /> Add
            </button>
          </div>
          <div className="space-y-0.5">
            {path.params.map((param) =>
              param.scope === 'operation' && !param.componentRef ? (
                <EditableParamRow key={`${param.scope}-${param.index}`} path={path} param={param} />
              ) : (
                <div
                  key={`${param.scope}-${param.index}`}
                  className="flex items-center gap-1 px-1 py-0.5 text-[10px] text-muted-foreground"
                  title={
                    param.componentRef
                      ? `components/parameters/${param.componentRef}; edit it in the source editor`
                      : 'Declared on the path item; edit it in the source editor'
                  }
                >
                  <span className="font-mono">{param.name}</span>
                  <span>in {param.in}</span>
                  <Badge variant="secondary" className="text-[9px] px-1 py-0">
                    {param.componentRef ? `→ ${param.componentRef}` : 'path-level'}
                  </Badge>
                </div>
              ),
            )}
          </div>
        </div>
      )}

      {/* Request body */}
      {(hasBody || editing) && (
        <div className="relative px-3 pt-2 pb-1">
          <div className="flex items-center gap-2 text-[11px]">
            <span className="font-medium text-muted-foreground text-[10px]">Body:</span>
            {editing ? (
              <EditSelect
                value={path.requestBodyRef ?? ''}
                options={bodyOptions}
                onCommit={(value) =>
                  editDoc((doc) =>
                    setRequestBodyRef(doc, path.path, path.method, value || null),
                  )
                }
                className="flex-1"
                title="Request body schema"
              />
            ) : (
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
            )}
            {hasBody && (
              <Handle
                type="source"
                position={Position.Right}
                id="source-body"
                className="!bg-green-500 !border-2 !border-background !w-3 !h-3"
                style={{ right: -6, top: '50%' }}
              />
            )}
          </div>
        </div>
      )}

      {/* Responses */}
      {(hasResponses || editing) && (
        <div className="px-2 py-1">
          <div className="flex items-center justify-between px-1">
            <button
              className="flex items-center gap-1 w-full text-left text-[11px] font-medium text-muted-foreground hover:text-foreground py-1 rounded transition-colors"
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              Responses ({path.responseRefs.length})
            </button>
            {editing && (
              <button
                type="button"
                className="nodrag nopan flex shrink-0 items-center gap-0.5 text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                onClick={(event) => {
                  event.stopPropagation()
                  editDoc((doc) => addResponse(doc, path.path, path.method))
                }}
              >
                <Plus size={11} /> Add
              </button>
            )}
          </div>

          {!collapsed && (
            <div className="space-y-0.5 mt-0.5">
              {path.responseRefs.map((resp) => (
                <div
                  key={resp.status}
                  className="relative flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted/50 text-[11px]"
                >
                  {editing ? (
                    <>
                      <CommitInput
                        value={resp.status}
                        onCommit={(status) =>
                          editDoc((doc) =>
                            updateResponse(doc, path.path, path.method, resp.status, {
                              status,
                            }),
                          )
                        }
                        className="w-12 font-mono"
                        title="Status code"
                      />
                      <EditSelect
                        value={resp.ref ?? ''}
                        options={bodyOptions}
                        onCommit={(value) =>
                          editDoc((doc) =>
                            updateResponse(doc, path.path, path.method, resp.status, {
                              ref: value || null,
                            }),
                          )
                        }
                        className="w-[104px]"
                        title={
                          resp.responseRef
                            ? `Body of components/responses/${resp.responseRef} (shared)`
                            : 'Response body schema'
                        }
                      />
                      <CommitInput
                        value={resp.description ?? ''}
                        onCommit={(description) =>
                          editDoc((doc) =>
                            updateResponse(doc, path.path, path.method, resp.status, {
                              description,
                            }),
                          )
                        }
                        className="flex-1"
                        placeholder="description"
                        title="Response description"
                      />
                      <button
                        type="button"
                        className="nodrag nopan shrink-0 text-muted-foreground transition-colors hover:text-destructive"
                        title="Delete response"
                        onClick={(event) => {
                          event.stopPropagation()
                          editDoc((doc) =>
                            deleteResponse(doc, path.path, path.method, resp.status),
                          )
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </>
                  ) : (
                    <>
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
                      {resp.responseRef && (
                        <Badge
                          variant="outline"
                          className="max-w-[96px] shrink-0 truncate border-purple-300 bg-purple-500/10 px-1 py-0 text-[9px] text-purple-600 dark:border-purple-700 dark:text-purple-400"
                          title={`components/responses/${resp.responseRef}`}
                        >
                          {resp.responseRef}
                        </Badge>
                      )}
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
                      {resp.description && (
                        <span
                          className="min-w-0 flex-1 truncate text-[10px] italic text-muted-foreground/70"
                          title={resp.description}
                        >
                          {resp.description}
                        </span>
                      )}
                    </>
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
      {editing ? (
        <div className="px-3 pb-2 pt-1">
          <CommitInput
            value={path.tags?.join(', ') ?? ''}
            onCommit={(value) =>
              editDoc((doc) =>
                updateOperation(doc, path.path, path.method, {
                  tags: value.split(',').map((tag) => tag.trim()).filter(Boolean),
                }),
              )
            }
            placeholder="tags, comma separated"
            title="Tags"
          />
        </div>
      ) : (
        path.tags &&
        path.tags.length > 0 && (
          <div className="px-3 pb-2 flex flex-wrap gap-1">
            {path.tags.map((tag) => (
              <Badge key={tag} variant="secondary" className="text-[9px] px-1.5 py-0">
                {tag}
              </Badge>
            ))}
          </div>
        )
      )}

      {/* Jump to the operation in the source editor */}
      {canRevealSource && (
        <div className="border-t border-border px-3 py-1.5">
          <button
            type="button"
            className="nodrag nopan text-[10px] text-muted-foreground transition-colors hover:text-foreground"
            title="Open the source editor at this operation"
            onClick={(event) => {
              event.stopPropagation()
              revealOperationInSource(path.path, path.method)
            }}
          >
            Go to definition
          </button>
        </div>
      )}
    </div>
  )
}

export default memo(PathNode)
