import { Fragment, memo, useState } from 'react'
import { Handle, Position, type NodeProps } from '@xyflow/react'
import {
  Check,
  ChevronDown,
  ChevronRight,
  EyeOff,
  Link2,
  Plus,
  Trash2,
} from 'lucide-react'
import type { ParsedSchema, SchemaProperty } from '@/lib/openapi-parser'
import { Badge } from '@/components/ui/badge'
import { CommitInput, EditSelect, EditToggle } from '@/components/edit-controls'
import { useSpecEditing } from '@/components/spec-editing'
import { cn } from '@/lib/utils'
import {
  addSchemaProperty,
  deleteSchema,
  deleteSchemaProperty,
  renameSchema,
  setSchemaDescription,
  updateSchemaProperty,
} from '@/lib/openapi-editor'

type SchemaNodeData = {
  schema: ParsedSchema
}

const PRIMITIVE_TYPES = ['string', 'number', 'integer', 'boolean', 'object', 'array']

function propertyTypeValue(prop: SchemaProperty): string {
  if (prop.refTarget) return `@${prop.refTarget}`
  if (prop.type.startsWith('array<')) return 'array'
  return prop.type
}

function EditablePropertyRow({
  schemaName,
  prop,
}: {
  schemaName: string
  prop: SchemaProperty
}) {
  const { editDoc, schemaNames } = useSpecEditing()
  const typeOptions = [
    ...PRIMITIVE_TYPES.map((type) => ({ value: type, label: type })),
    ...schemaNames.map((name) => ({ value: `@${name}`, label: `→ ${name}` })),
  ]

  return (
    <div className="rounded border border-transparent px-1 py-1 hover:border-border/70">
      <div className="flex items-center gap-1">
        <EditToggle
          active={prop.required}
          onToggle={() =>
            editDoc((doc) =>
              updateSchemaProperty(doc, schemaName, prop.name, {
                required: !prop.required,
              }),
            )
          }
          title={prop.required ? 'Required (click to make optional)' : 'Optional (click to make required)'}
        >
          {prop.required ? <Check size={11} /> : null}
        </EditToggle>
        <CommitInput
          value={prop.name}
          onCommit={(name) =>
            editDoc((doc) =>
              updateSchemaProperty(doc, schemaName, prop.name, { name }),
            )
          }
          className="flex-1 font-mono"
          title="Property name"
        />
        <EditSelect
          value={propertyTypeValue(prop)}
          options={typeOptions}
          onCommit={(value) => {
            editDoc((doc) => {
              if (value.startsWith('@')) {
                updateSchemaProperty(doc, schemaName, prop.name, {
                  ref: value.slice(1),
                })
              } else {
                updateSchemaProperty(doc, schemaName, prop.name, {
                  ref: null,
                  type: value,
                })
              }
            })
          }}
          className="w-24"
          title="Property type or $ref target"
        />
        <button
          type="button"
          className="nodrag nopan shrink-0 text-muted-foreground transition-colors hover:text-destructive"
          title="Delete property"
          onClick={(event) => {
            event.stopPropagation()
            editDoc((doc) => deleteSchemaProperty(doc, schemaName, prop.name))
          }}
        >
          <Trash2 size={12} />
        </button>
      </div>
      <div className="mt-1 flex items-center gap-1 pl-6">
        <CommitInput
          value={prop.description ?? ''}
          onCommit={(description) =>
            editDoc((doc) =>
              updateSchemaProperty(doc, schemaName, prop.name, { description }),
            )
          }
          className="flex-1"
          placeholder="description"
          title="Description (Ctrl/⌘+Enter to apply)"
          multiline
        />
        <CommitInput
          value={prop.format ?? ''}
          onCommit={(format) =>
            editDoc((doc) =>
              updateSchemaProperty(doc, schemaName, prop.name, { format }),
            )
          }
          className="w-[68px]"
          placeholder="format"
          title="Format (e.g. int64, date-time)"
        />
        <CommitInput
          value={prop.enum?.join(', ') ?? ''}
          onCommit={(value) =>
            editDoc((doc) =>
              updateSchemaProperty(doc, schemaName, prop.name, {
                enumValues: value
                  ? value.split(',').map((item) => item.trim()).filter(Boolean)
                  : null,
              }),
            )
          }
          className="w-24"
          placeholder="enum"
          title="Enum values, comma separated"
        />
        {prop.constValue !== undefined && (
          <span
            className="max-w-[100px] shrink-0 truncate rounded bg-pink-500/10 px-1 font-mono text-[10px] text-pink-600 dark:text-pink-400"
            title={`const: ${prop.constValue}`}
          >
            const {prop.constValue}
          </span>
        )}
        {prop.arrayItemRef && (
          <span
            className="max-w-[110px] shrink-0 truncate rounded bg-purple-500/10 px-1 font-mono text-[10px] text-purple-600 dark:text-purple-400"
            title={`array items: ${prop.arrayItemRef}`}
          >
            items: {prop.arrayItemRef}
          </span>
        )}
      </div>
      {prop.exampleJson && (
        <div className="mt-1 pl-6">
          <pre className="max-h-48 overflow-auto rounded bg-muted/50 p-2 font-mono text-[10px] leading-relaxed text-foreground">
            {prop.exampleJson}
          </pre>
        </div>
      )}
    </div>
  )
}

function SchemaNode({ data, selected }: NodeProps) {
  const { schema } = data as unknown as SchemaNodeData
  const { enabled: editing, editDoc, canRevealSource, revealInSource } = useSpecEditing()
  const [collapsed, setCollapsed] = useState(false)
  const [showRaw, setShowRaw] = useState(false)
  const [expandedInlines, setExpandedInlines] = useState<Set<string>>(new Set())

  const typeColor = typeBadgeColor(schema.type)
  const propRefs = new Set<string>()
  for (const prop of schema.properties) {
    if (prop.refTarget) propRefs.add(prop.refTarget)
    if (prop.arrayItemRef) propRefs.add(prop.arrayItemRef)
  }
  const otherRefs = schema.refs.filter((r) => !propRefs.has(r))

  function focusRef(ref: string) {
    window.dispatchEvent(new CustomEvent('focus-schema', { detail: ref }))
  }

  function showReferencing() {
    const allIds = [schema.name, ...schema.inboundRefs]
    window.dispatchEvent(
      new CustomEvent('fit-to-nodes', { detail: { nodeIds: allIds } }),
    )
  }

  function toggleInline(name: string) {
    setExpandedInlines((prev) => {
      const next = new Set(prev)
      if (next.has(name)) {
        next.delete(name)
      } else {
        next.add(name)
      }
      return next
    })
  }

  function handleDeleteSchema() {
    if (schema.inboundRefs.length > 0) return
    if (!window.confirm(`Delete schema "${schema.name}"?`)) return
    editDoc((doc) => deleteSchema(doc, schema.name))
  }

  return (
    <div
      className={cn(
        'bg-card border rounded-xl shadow-md text-sm overflow-hidden transition-shadow',
        selected ? 'border-primary ring-2 ring-primary/30' : 'border-border',
        editing && !selected && 'border-purple-500/30 ring-1 ring-purple-500/10',
      )}
    >
      {/* Target handle — left side, aligned with title */}
      <Handle
        type="target"
        position={Position.Left}
        id="target"
        className="!bg-purple-500 !border-2 !border-background !w-3 !h-3"
        style={{ top: 28 }}
      />

      {/* Header */}
      <div className="bg-muted/50 px-3 py-2.5 flex items-center justify-between gap-2 border-b border-border">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {editing ? (
            <CommitInput
              value={schema.name}
              onCommit={(name) =>
                editDoc((doc) => renameSchema(doc, schema.name, name))
              }
              className="flex-1 font-semibold"
              title="Schema name"
            />
          ) : (
            <span className="font-semibold text-foreground truncate">{schema.name}</span>
          )}
          <Badge variant="secondary" className={cn('text-[10px] px-1.5 py-0 shrink-0', typeColor)}>
            {schema.type}
          </Badge>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {schema.inboundRefs.length > 0 && (
            <button
              className="hover:bg-purple-500/10 rounded p-0.5 text-muted-foreground hover:text-purple-500 transition-colors"
              onClick={(e) => {
                e.stopPropagation()
                showReferencing()
              }}
              title={`Referenced by: ${schema.inboundRefs.join(', ')} (click to show all)`}
            >
              <Link2 size={14} />
            </button>
          )}
          {editing && (
            <button
              className="nodrag nopan rounded p-0.5 text-muted-foreground transition-colors hover:text-destructive disabled:opacity-40"
              onClick={(e) => {
                e.stopPropagation()
                handleDeleteSchema()
              }}
              disabled={schema.inboundRefs.length > 0}
              title={
                schema.inboundRefs.length > 0
                  ? `Cannot delete: referenced by ${schema.inboundRefs.join(', ')}`
                  : 'Delete schema'
              }
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            className="nodrag nopan hover:bg-muted rounded p-0.5 text-muted-foreground hover:text-foreground transition-colors"
            onClick={(e) => {
              e.stopPropagation()
              window.dispatchEvent(
                new CustomEvent('hide-schema', { detail: schema.name }),
              )
            }}
            title="Hide this definition"
          >
            <EyeOff size={14} />
          </button>
        </div>
      </div>

      {/* Schema-level enum values */}
      {schema.enum && schema.enum.length > 0 && (
        <div className="flex flex-wrap gap-1 px-3 pt-2">
          {schema.enum.map((value) => (
            <Badge
              key={value}
              variant="secondary"
              className="px-1.5 py-0 font-mono text-[10px]"
            >
              {value}
            </Badge>
          ))}
        </div>
      )}

      {/* Description */}
      {editing ? (
        <div className="px-3 pt-2">
          <CommitInput
            value={schema.description ?? ''}
            onCommit={(description) =>
              editDoc((doc) => setSchemaDescription(doc, schema.name, description))
            }
            multiline
            placeholder="Description"
            title="Schema description"
          />
        </div>
      ) : (
        schema.description && (
          <div className="whitespace-pre-line px-3 pt-2 text-[11px] text-muted-foreground leading-relaxed">
            {schema.description}
          </div>
        )
      )}

      {/* Example (object/array) */}
      {schema.exampleJson && (
        <div className="px-3 pt-2">
          <span className="text-[9px] font-medium uppercase tracking-wide text-muted-foreground">
            Example
          </span>
          <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted/60 p-2 font-mono text-[10px] leading-relaxed text-foreground">
            {schema.exampleJson}
          </pre>
        </div>
      )}

      {/* Properties */}
      {(schema.properties.length > 0 || editing) && (
        <div className="px-2 py-1">
          <button
            className="flex items-center gap-1 w-full text-left text-[11px] font-medium text-muted-foreground hover:text-foreground py-1 px-1 rounded transition-colors"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            Properties ({schema.properties.length})
          </button>

          {!collapsed && (
            <div className="space-y-0.5 mt-0.5">
              {editing
                ? schema.properties.map((prop) => (
                    <EditablePropertyRow
                      key={prop.name}
                      schemaName={schema.name}
                      prop={prop}
                    />
                  ))
                : schema.properties.map((prop) => {
                    const hasNested = prop.nestedProperties && prop.nestedProperties.length > 0
                    const isInlineExpanded = expandedInlines.has(prop.name)

                    return (
                      <div key={prop.name}>
                        <div
                          className={cn(
                            'relative flex items-center gap-2 px-2 py-1 rounded transition-colors group text-[11px]',
                            prop.refTarget || prop.arrayItemRef
                              ? 'hover:bg-purple-500/10 cursor-pointer'
                              : hasNested
                                ? 'hover:bg-muted/50 cursor-pointer'
                                : 'hover:bg-muted/50',
                          )}
                          onClick={(event) => {
                            if (prop.refTarget) {
                              event.stopPropagation()
                              focusRef(prop.refTarget)
                            } else if (prop.arrayItemRef) {
                              event.stopPropagation()
                              focusRef(prop.arrayItemRef)
                            } else if (hasNested) {
                              toggleInline(prop.name)
                            }
                          }}
                          title={
                            prop.refTarget
                              ? `Go to ${prop.refTarget}`
                              : prop.arrayItemRef
                                ? `Go to ${prop.arrayItemRef}`
                                : hasNested
                                  ? `${isInlineExpanded ? 'Collapse' : 'Expand'} nested object`
                                  : undefined
                          }
                        >
                          {/* Expand toggle for inline objects */}
                          {hasNested && (
                            <span className="shrink-0 text-muted-foreground">
                              {isInlineExpanded ? (
                                <ChevronDown size={12} />
                              ) : (
                                <ChevronRight size={12} />
                              )}
                            </span>
                          )}
                          <span
                            className={cn(
                              'font-mono',
                              prop.required ? 'text-foreground font-semibold' : 'text-muted-foreground',
                            )}
                          >
                            {prop.name}
                            {!prop.required && '?'}
                          </span>
                          <span className="text-muted-foreground/70">:</span>
                          {prop.refTarget ? (
                            <Badge
                              variant="outline"
                              className="text-[10px] px-1.5 py-0 bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-300 dark:border-purple-700 cursor-pointer hover:bg-purple-500/20"
                            >
                              {prop.refTarget}
                            </Badge>
                          ) : prop.arrayItemRef ? (
                            <span className="inline-flex min-w-0 items-center gap-0.5 font-mono text-blue-600 dark:text-blue-400">
                              array&lt;
                              <Badge
                                variant="outline"
                                className="cursor-pointer border-purple-300 bg-purple-500/10 px-1 py-0 text-[9px] text-purple-600 hover:bg-purple-500/20 dark:border-purple-700 dark:text-purple-400"
                                onClick={(event) => {
                                  event.stopPropagation()
                                  if (prop.arrayItemRef) focusRef(prop.arrayItemRef)
                                }}
                              >
                                {prop.arrayItemRef}
                              </Badge>
                              &gt;
                              {prop.format ? ` <${prop.format}>` : ''}
                              {prop.nullable ? ' | null' : ''}
                            </span>
                          ) : (
                            <span className="text-blue-600 dark:text-blue-400 font-mono">
                              {prop.type}
                              {prop.format ? `<${prop.format}>` : ''}
                              {prop.enum ? ` (enum)` : ''}
                              {prop.nullable ? ' | null' : ''}
                              {hasNested ? ` {${prop.nestedProperties!.length}}` : ''}
                            </span>
                          )}
                          {prop.constValue !== undefined && (
                            <span
                              className="min-w-0 max-w-[120px] truncate rounded bg-pink-500/10 px-1 font-mono text-[10px] text-pink-600 dark:text-pink-400"
                              title={`const: ${prop.constValue}`}
                            >
                              const {prop.constValue}
                            </span>
                          )}
                          {prop.description && !prop.enum?.length && (
                            <span className="text-muted-foreground/60 truncate hidden group-hover:inline ml-auto italic max-w-[120px]">
                              {prop.description}
                            </span>
                          )}

                          {/* Source handle — right side of each $ref property */}
                          {(prop.refTarget || prop.arrayItemRef) && (
                            <Handle
                              type="source"
                              position={Position.Right}
                              id={`source-${prop.name}`}
                              className="!bg-purple-500 !border-2 !border-background !w-3 !h-3"
                              style={{ right: -6, top: '50%' }}
                            />
                          )}
                        </div>

                        {/* Enum values, then a full multiline description */}
                        {prop.enum && prop.enum.length > 0 && (
                          <div className="mt-0.5 px-2 pb-0.5 pl-8">
                            <div className="flex flex-wrap gap-1">
                              {prop.enum.map((value) => (
                                <Badge
                                  key={value}
                                  variant="secondary"
                                  className="px-1.5 py-0 font-mono text-[9px]"
                                >
                                  {value}
                                </Badge>
                              ))}
                            </div>
                            {prop.description && (
                              <p className="mt-1 whitespace-pre-line text-[10px] italic leading-relaxed text-muted-foreground/80">
                                {prop.description}
                              </p>
                            )}
                          </div>
                        )}

                        {prop.exampleJson && (
                          <div className="mt-0.5 px-2 pb-1 pl-8">
                            <pre className="max-h-48 overflow-auto rounded bg-muted/50 p-2 font-mono text-[10px] leading-relaxed text-foreground">
                              {prop.exampleJson}
                            </pre>
                          </div>
                        )}

                        {/* Nested inline properties */}
                        {hasNested && isInlineExpanded && (
                          <div className="ml-4 pl-3 border-l-2 border-border/60 space-y-0.5 mt-0.5">
                            {prop.nestedProperties!.map((np) => (
                              <Fragment key={np.name}>
                              <div
                                className={cn(
                                  'relative flex items-center gap-2 px-2 py-1 rounded transition-colors group text-[11px]',
                                  np.refTarget || np.arrayItemRef
                                    ? 'hover:bg-purple-500/10 cursor-pointer'
                                    : 'hover:bg-muted/50',
                                )}
                                onClick={(event) => {
                                  if (np.refTarget) {
                                    event.stopPropagation()
                                    focusRef(np.refTarget)
                                  } else if (np.arrayItemRef) {
                                    event.stopPropagation()
                                    focusRef(np.arrayItemRef)
                                  }
                                }}
                                title={
                                  np.refTarget
                                    ? `Go to ${np.refTarget}`
                                    : np.arrayItemRef
                                      ? `Go to ${np.arrayItemRef}`
                                      : undefined
                                }
                              >
                                <span
                                  className={cn(
                                    'font-mono',
                                    np.required ? 'text-foreground font-semibold' : 'text-muted-foreground',
                                  )}
                                >
                                  {np.name}
                                  {!np.required && '?'}
                                </span>
                                <span className="text-muted-foreground/70">:</span>
                                {np.refTarget ? (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px] px-1.5 py-0 bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-300 dark:border-purple-700 cursor-pointer hover:bg-purple-500/20"
                                  >
                                    {np.refTarget}
                                  </Badge>
                                ) : np.arrayItemRef ? (
                                  <span className="inline-flex min-w-0 items-center gap-0.5 font-mono text-blue-600 dark:text-blue-400">
                                    array&lt;
                                    <Badge
                                      variant="outline"
                                      className="cursor-pointer border-purple-300 bg-purple-500/10 px-1 py-0 text-[9px] text-purple-600 hover:bg-purple-500/20 dark:border-purple-700 dark:text-purple-400"
                                      onClick={(event) => {
                                        event.stopPropagation()
                                        if (np.arrayItemRef) focusRef(np.arrayItemRef)
                                      }}
                                    >
                                      {np.arrayItemRef}
                                    </Badge>
                                    &gt;
                                    {np.format ? ` <${np.format}>` : ''}
                                    {np.nullable ? ' | null' : ''}
                                  </span>
                                ) : (
                                  <span className="text-blue-600 dark:text-blue-400 font-mono">
                                    {np.type}
                                    {np.format ? `<${np.format}>` : ''}
                                    {np.enum ? ` (enum)` : ''}
                                    {np.nullable ? ' | null' : ''}
                                  </span>
                                )}
                                {np.constValue !== undefined && (
                                  <span
                                    className="min-w-0 max-w-[120px] truncate rounded bg-pink-500/10 px-1 font-mono text-[10px] text-pink-600 dark:text-pink-400"
                                    title={`const: ${np.constValue}`}
                                  >
                                    const {np.constValue}
                                  </span>
                                )}
                                {np.description && !np.enum?.length && (
                                  <span className="text-muted-foreground/60 truncate hidden group-hover:inline ml-auto italic max-w-[120px]">
                                    {np.description}
                                  </span>
                                )}
                                {(np.refTarget || np.arrayItemRef) && (
                                  <Handle
                                    type="source"
                                    position={Position.Right}
                                    id={`source-${np.name}`}
                                    className="!bg-purple-500 !border-2 !border-background !w-3 !h-3"
                                    style={{ right: -6, top: '50%' }}
                                  />
                                )}
                              </div>
                              {np.enum && np.enum.length > 0 && (
                                <div className="mt-0.5 px-2 pb-0.5 pl-8">
                                  <div className="flex flex-wrap gap-1">
                                    {np.enum.map((value) => (
                                      <Badge
                                        key={value}
                                        variant="secondary"
                                        className="px-1.5 py-0 font-mono text-[9px]"
                                      >
                                        {value}
                                      </Badge>
                                    ))}
                                  </div>
                                  {np.description && (
                                    <p className="mt-1 whitespace-pre-line text-[10px] italic leading-relaxed text-muted-foreground/80">
                                      {np.description}
                                    </p>
                                  )}
                                </div>
                              )}
                              {np.exampleJson && (
                                <div className="mt-0.5 px-2 pb-1 pl-8">
                                  <pre className="max-h-48 overflow-auto rounded bg-muted/50 p-2 font-mono text-[10px] leading-relaxed text-foreground">
                                    {np.exampleJson}
                                  </pre>
                                </div>
                              )}
                              </Fragment>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}

              {editing && (
                <button
                  type="button"
                  className="nodrag nopan mt-1 flex w-full items-center gap-1 rounded px-1 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation()
                    editDoc((doc) => addSchemaProperty(doc, schema.name))
                  }}
                >
                  <Plus size={12} />
                  Add property
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Non-property refs (oneOf, allOf, additionalProperties, etc.) */}
      {otherRefs.length > 0 && (
        <div className="px-3 py-2">
          <span className="text-[10px] font-medium text-muted-foreground block mb-1">
            {schema.type === 'oneOf' ? 'One of:'
              : schema.type === 'allOf' ? 'All of:'
              : 'References:'}
          </span>
          <div className="flex flex-wrap gap-1 relative">
            {otherRefs.map((ref) => (
              <Badge
                key={ref}
                variant="outline"
                className="text-[10px] px-1.5 py-0 bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-300 dark:border-purple-700 cursor-pointer hover:bg-purple-500/20"
                onClick={(e) => {
                  e.stopPropagation()
                  focusRef(ref)
                }}
              >
                {ref}
              </Badge>
            ))}
            {/* Generic source handle for top-level refs */}
            <Handle
              type="source"
              position={Position.Right}
              id="source"
              className="!bg-purple-500 !border-2 !border-background !w-3 !h-3"
              style={{ right: -6, top: '50%' }}
            />
          </div>
        </div>
      )}

      {/* Inbound refs summary (collapsed hint) */}
      {schema.inboundRefs.length > 0 && (
        <div className="px-3 pb-1.5">
          <span className="text-[9px] text-muted-foreground">
            ← {schema.inboundRefs.length} reference{schema.inboundRefs.length > 1 ? 's' : ''}
          </span>
        </div>
      )}

      {/* Raw toggle / jump to source */}
      <div className="border-t border-border px-3 py-1.5">
        <button
          className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
          title={
            canRevealSource
              ? 'Open the source editor at this definition'
              : undefined
          }
          onClick={() => {
            if (canRevealSource) {
              revealInSource(schema.name)
            } else {
              setShowRaw(!showRaw)
            }
          }}
        >
          {canRevealSource
            ? 'Go to definition'
            : showRaw
              ? 'Hide raw'
              : 'Show raw'}
        </button>
        {!canRevealSource && showRaw && (
          <pre className="mt-1 text-[10px] bg-muted p-2 rounded max-h-32 overflow-auto font-mono whitespace-pre-wrap break-all">
            {JSON.stringify(schema.raw, null, 2)}
          </pre>
        )}
      </div>
    </div>
  )
}

function typeBadgeColor(type: string): string {
  if (type === 'object') return 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
  if (type === 'array') return 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
  if (type === 'string') return 'bg-green-500/10 text-green-600 dark:text-green-400'
  if (type === 'number' || type === 'integer') return 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400'
  if (type === 'boolean') return 'bg-orange-500/10 text-orange-600 dark:text-orange-400'
  if (type === '$ref' || type === 'allOf' || type === 'oneOf' || type === 'anyOf')
    return 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
  if (type === 'enum') return 'bg-pink-500/10 text-pink-600 dark:text-pink-400'
  return ''
}

export default memo(SchemaNode)
