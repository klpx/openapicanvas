import dagre from 'dagre'
import type { Node, Edge } from '@xyflow/react'
import type { ParsedOpenApi, ParsedPath, ParsedSchema } from './openapi-parser'
import {
  operationLayoutKey,
  schemaLayoutKey,
  type CanvasPoint,
} from './canvas-layout'

export interface LayoutResult {
  nodes: Node[]
  edges: Edge[]
}

export interface LayoutOptions {
  /** Reserve extra space for inline editing controls. */
  editable?: boolean
  /** Saved positions from the layout sidecar, keyed by layoutKey. */
  positions?: Record<string, CanvasPoint>
}

const SCHEMA_WIDTH = 320
const SCHEMA_WIDTH_EDIT = 400
const SCHEMA_HEADER_HEIGHT = 60
const SCHEMA_PROP_HEIGHT = 28
const SCHEMA_PROP_HEIGHT_EDIT = 82
const SCHEMA_FOOTER_HEIGHT = 36
const SCHEMA_DESC_HEIGHT = 24
const SCHEMA_DESC_HEIGHT_EDIT = 56
const PATH_WIDTH = 280
const PATH_WIDTH_EDIT = 380
const PATH_HEIGHT = 110
const PATH_RESP_ITEM = 24
const PATH_RESP_ITEM_EDIT = 30
const PATH_FOOTER_HEIGHT = 26
const PATH_CHAR_WIDTH = 6.6
const PATH_LINE_HEIGHT = 15
const CHIP_CHAR_WIDTH = 7
const CHIP_LINE_HEIGHT = 20
const DESCRIPTION_LINE_HEIGHT = 15
const EXAMPLE_LINE_HEIGHT = 13
const EXAMPLE_MAX_LINES = 12

function exampleHeight(json: string | undefined): number {
  if (!json) return 0
  return 34 + Math.min(json.split('\n').length, EXAMPLE_MAX_LINES) * EXAMPLE_LINE_HEIGHT
}

function propertyExampleHeight(json: string | undefined): number {
  if (!json) return 0
  return 20 + Math.min(json.split('\n').length, EXAMPLE_MAX_LINES) * EXAMPLE_LINE_HEIGHT
}

function chipLines(values: string[], width: number): number {
  const perLine = Math.max(8, Math.floor((width - 40) / CHIP_CHAR_WIDTH))
  let lines = 1
  let used = 0
  for (const value of values) {
    const chips = Math.min(value.length + 3, perLine)
    if (used > 0 && used + chips > perLine) {
      lines++
      used = chips
    } else {
      used += chips
    }
  }
  return lines
}

function descriptionLines(text: string, width: number): number {
  const perLine = Math.max(16, Math.floor((width - 40) / 6))
  return text
    .split('\n')
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0)
}

function estimatePathLines(pathUrl: string, width: number): number {
  // Header: horizontal padding, method badge, hide button and gaps.
  const available = Math.max(80, width - 24 - 48 - 18 - 16)
  const charsPerLine = Math.max(8, Math.floor(available / PATH_CHAR_WIDTH))
  return Math.max(1, Math.ceil(pathUrl.length / charsPerLine))
}

function estimateSchemaHeight(schema: ParsedSchema, editable: boolean): number {
  if (editable) {
    let h = 70 + SCHEMA_DESC_HEIGHT_EDIT + 26 + 30
    if (schema.enum && schema.enum.length > 0) {
      h += chipLines(schema.enum, SCHEMA_WIDTH_EDIT) * CHIP_LINE_HEIGHT + 8
    }
    h += exampleHeight(schema.exampleJson)
    for (const prop of schema.properties) {
      h += SCHEMA_PROP_HEIGHT_EDIT + propertyExampleHeight(prop.exampleJson)
    }
    if (schema.refs.length > 0 && schema.properties.length === 0) h += 50
    return h
  }

  let h = SCHEMA_HEADER_HEIGHT + SCHEMA_FOOTER_HEIGHT
  if (schema.enum && schema.enum.length > 0) {
    h += chipLines(schema.enum, SCHEMA_WIDTH) * CHIP_LINE_HEIGHT + 8
  }
  h += exampleHeight(schema.exampleJson)
  if (schema.description) {
    h += Math.max(
      SCHEMA_DESC_HEIGHT,
      descriptionLines(schema.description, SCHEMA_WIDTH) *
        DESCRIPTION_LINE_HEIGHT,
    )
  }
  if (schema.properties.length > 0) {
    h += 24
    for (const prop of schema.properties) {
      h += SCHEMA_PROP_HEIGHT
      if (prop.enum && prop.enum.length > 0) {
        h += chipLines(prop.enum, SCHEMA_WIDTH) * CHIP_LINE_HEIGHT
        if (prop.description) {
          h +=
            descriptionLines(prop.description, SCHEMA_WIDTH) *
            DESCRIPTION_LINE_HEIGHT
        }
      }
      h += propertyExampleHeight(prop.exampleJson)
    }
  } else if (schema.refs.length > 0) {
    h += 40 + 24 * Math.ceil(schema.refs.length / 2)
  }
  return Math.max(h, 60)
}

function estimatePathHeight(path: ParsedPath, editable: boolean): number {
  if (editable) {
    let h = 78 + 34 + 34 + 32 // header, summary, body, tags
    h += 28 + path.params.length * 26 + 26 // parameters section + add button
    h += 28 + path.responseRefs.length * PATH_RESP_ITEM_EDIT + 26 // responses
    h += PATH_FOOTER_HEIGHT
    return Math.max(h, 150)
  }
  const wrappedLines = estimatePathLines(path.path, PATH_WIDTH)
  return (
    Math.max(PATH_HEIGHT, 80 + path.responseRefs.length * PATH_RESP_ITEM) +
    (wrappedLines - 1) * PATH_LINE_HEIGHT +
    PATH_FOOTER_HEIGHT
  )
}

/**
 * Convert parsed OpenAPI into React Flow nodes and edges using dagre for layout.
 * Schema <-> Schema edges use per-property source handles (source-{propName})
 * and a single target handle (target).
 * Path -> Schema edges use source-{status} and target.
 */
export function buildLayout(
  spec: ParsedOpenApi,
  hiddenNodes: Set<string>,
  options: LayoutOptions = {},
): LayoutResult {
  const editable = options.editable ?? false
  const positions = options.positions ?? {}
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  g.setGraph({ rankdir: 'LR', nodesep: 80, ranksep: 120, marginx: 60, marginy: 60 })

  const schemaMap = new Map(spec.schemas.map((s) => [s.name, s]))

  // === Build nodes ===
  const nodes: Node[] = []
  const nodeWidthMap = new Map<string, number>()
  const nodeHeightMap = new Map<string, number>()

  for (const schema of spec.schemas) {
    if (hiddenNodes.has(schema.name)) continue
    const w = editable ? SCHEMA_WIDTH_EDIT : SCHEMA_WIDTH
    const h = estimateSchemaHeight(schema, editable)
    g.setNode(schema.name, { width: w, height: h })
    nodeWidthMap.set(schema.name, w)
    nodeHeightMap.set(schema.name, h)
  }

  for (const path of spec.paths) {
    if (hiddenNodes.has(path.id)) continue
    const w = editable ? PATH_WIDTH_EDIT : PATH_WIDTH
    const h = estimatePathHeight(path, editable)
    g.setNode(path.id, { width: w, height: h })
    nodeWidthMap.set(path.id, w)
    nodeHeightMap.set(path.id, h)
  }

  // === Build edges (dagre) ===

  // Schema-to-schema edges (one edge per source node/target pair; handle per property)
  const schemaEdgeSet = new Set<string>()
  for (const schema of spec.schemas) {
    if (hiddenNodes.has(schema.name)) continue
    for (const ref of schema.refs) {
      if (hiddenNodes.has(ref)) continue
      if (!schemaMap.has(ref)) continue
      const edgeKey = `${schema.name}->${ref}`
      if (schemaEdgeSet.has(edgeKey)) continue
      schemaEdgeSet.add(edgeKey)
      g.setEdge(schema.name, ref)
    }
  }

  // Path-to-schema edges
  const pathEdgeSet = new Set<string>()
  for (const path of spec.paths) {
    if (hiddenNodes.has(path.id)) continue
    for (const schemaName of path.refs) {
      if (hiddenNodes.has(schemaName)) continue
      if (!schemaMap.has(schemaName)) continue
      const edgeKey = `${path.id}->${schemaName}`
      if (pathEdgeSet.has(edgeKey)) continue
      pathEdgeSet.add(edgeKey)
      g.setEdge(path.id, schemaName)
    }
  }

  // Run dagre layout
  dagre.layout(g)

  // Convert dagre result to React Flow nodes
  for (const nodeId of g.nodes()) {
    const dagreNode = g.node(nodeId)
    const isPath = spec.paths.some((p) => p.id === nodeId)
    const isSchema = schemaMap.has(nodeId)

    if (isSchema) {
      const schema = schemaMap.get(nodeId)!
      const width = nodeWidthMap.get(nodeId) ?? (editable ? SCHEMA_WIDTH_EDIT : SCHEMA_WIDTH)
      const height = nodeHeightMap.get(nodeId) ?? 80
      const layoutKey = schemaLayoutKey(schema.name)
      const saved = positions[layoutKey]
      nodes.push({
        id: nodeId,
        type: 'schemaNode',
        position: saved
          ? { x: saved.x, y: saved.y }
          : { x: dagreNode.x - width / 2, y: dagreNode.y - height / 2 },
        data: { schema, layoutKey },
        style: { width },
      })
    } else if (isPath) {
      const path = spec.paths.find((p) => p.id === nodeId)!
      const width = nodeWidthMap.get(nodeId) ?? (editable ? PATH_WIDTH_EDIT : PATH_WIDTH)
      const height = nodeHeightMap.get(nodeId) ?? PATH_HEIGHT
      const layoutKey = operationLayoutKey(path.path, path.method)
      const saved = positions[layoutKey]
      nodes.push({
        id: nodeId,
        type: 'pathNode',
        position: saved
          ? { x: saved.x, y: saved.y }
          : { x: dagreNode.x - width / 2, y: dagreNode.y - height / 2 },
        data: { path, schemaMap: Object.fromEntries(schemaMap), layoutKey },
        style: { width },
      })
    }
  }

  // === Build React Flow edges with proper handles ===

  const edges: Edge[] = []

  // Schema-to-schema edges
  const propEdgeSet = new Set<string>()

  // Collect property-level refs so we know which are covered
  for (const schema of spec.schemas) {
    if (hiddenNodes.has(schema.name)) continue

    // Build set of refs covered by property handles
    const propRefs = new Set<string>()
    for (const prop of schema.properties) {
      if (prop.refTarget) propRefs.add(prop.refTarget)
      if (prop.arrayItemRef) propRefs.add(prop.arrayItemRef)
    }

    // Per-target edges: several properties may reference the same schema;
    // draw a single line from the first such property. Every property row
    // still navigates on click independently.
    const linkedTargets = new Set<string>()
    for (const prop of schema.properties) {
      const target = prop.refTarget ?? prop.arrayItemRef
      if (!target) continue
      if (linkedTargets.has(target)) continue
      linkedTargets.add(target)
      if (hiddenNodes.has(target)) continue
      if (!schemaMap.has(target)) continue

      const edgeId = `${schema.name}->${target}`
      if (propEdgeSet.has(edgeId)) continue
      propEdgeSet.add(edgeId)

      edges.push({
        id: edgeId,
        source: schema.name,
        target,
        sourceHandle: `source-${prop.name}`,
        targetHandle: 'target',
        type: 'smoothstep',
        style: { stroke: '#a855f7', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed', color: '#a855f7' },
      })
    }

    // Any remaining refs not covered by properties (oneOf, allOf, additionalProperties, etc.)
    for (const ref of schema.refs) {
      if (propRefs.has(ref)) continue // already handled by property edge
      if (hiddenNodes.has(ref)) continue
      if (!schemaMap.has(ref)) continue

      const edgeId = `${schema.name}->${ref}`
      if (propEdgeSet.has(edgeId)) continue
      propEdgeSet.add(edgeId)

      edges.push({
        id: edgeId,
        source: schema.name,
        target: ref,
        sourceHandle: 'source',
        targetHandle: 'target',
        type: 'smoothstep',
        style: { stroke: '#a855f7', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed', color: '#a855f7' },
      })
    }
  }

  // Path-to-schema edges
  for (const path of spec.paths) {
    if (hiddenNodes.has(path.id)) continue

    if (path.requestBodyRef && schemaMap.has(path.requestBodyRef) && !hiddenNodes.has(path.requestBodyRef)) {
      edges.push({
        id: `${path.id}-body->${path.requestBodyRef}`,
        source: path.id,
        target: path.requestBodyRef,
        sourceHandle: 'source-body',
        targetHandle: 'target',
        type: 'smoothstep',
        style: { stroke: '#22c55e', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed', color: '#22c55e' },
        label: 'body',
        labelStyle: { fontSize: 9, fill: '#22c55e' },
      })
    }

    // Responses that share a schema are drawn as a single line; the label
    // lists every status, and each response badge still navigates on click.
    const responseTargets = new Map<
      string,
      { firstStatus: string; statuses: string[] }
    >()
    for (const resp of path.responseRefs) {
      if (!resp.ref) continue
      const existing = responseTargets.get(resp.ref)
      if (existing) {
        existing.statuses.push(resp.status)
      } else {
        responseTargets.set(resp.ref, {
          firstStatus: resp.status,
          statuses: [resp.status],
        })
      }
    }

    for (const [target, { firstStatus, statuses }] of responseTargets) {
      if (!schemaMap.has(target)) continue
      if (hiddenNodes.has(target)) continue

      edges.push({
        id: `response:${path.id}->${target}`,
        source: path.id,
        target,
        sourceHandle: `source-${firstStatus}`,
        targetHandle: 'target',
        type: 'smoothstep',
        style: { stroke: '#3b82f6', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed', color: '#3b82f6' },
        label: statuses.join(', '),
        labelStyle: { fontSize: 9, fill: '#3b82f6' },
      })
    }
  }

  return { nodes, edges }
}
