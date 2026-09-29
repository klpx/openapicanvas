import dagre from 'dagre'
import type { Node, Edge } from '@xyflow/react'
import type { ParsedOpenApi, ParsedSchema } from './openapi-parser'

export interface LayoutResult {
  nodes: Node[]
  edges: Edge[]
}

const SCHEMA_WIDTH = 320
const SCHEMA_HEADER_HEIGHT = 60
const SCHEMA_PROP_HEIGHT = 28
const SCHEMA_FOOTER_HEIGHT = 36
const SCHEMA_DESC_HEIGHT = 24
const PATH_WIDTH = 280
const PATH_HEIGHT = 110
const PATH_RESP_ITEM = 24

function estimateSchemaHeight(schema: ParsedSchema): number {
  let h = SCHEMA_HEADER_HEIGHT + SCHEMA_FOOTER_HEIGHT
  if (schema.description) h += SCHEMA_DESC_HEIGHT
  if (schema.properties.length > 0) {
    // Title row + properties
    h += 24 + schema.properties.length * SCHEMA_PROP_HEIGHT
  } else if (schema.refs.length > 0) {
    h += 40 + 24 * Math.ceil(schema.refs.length / 2)
  }
  return Math.max(h, 60)
}

function estimatePathHeight(responseCount: number): number {
  return Math.max(PATH_HEIGHT, 80 + responseCount * PATH_RESP_ITEM)
}

/**
 * Convert parsed OpenAPI into React Flow nodes and edges using dagre for layout.
 * Schema <-> Schema edges use per-property source handles (source-{propName})
 * and a single target handle (target).
 * Path -> Schema edges use source-{status} and target.
 */
export function buildLayout(spec: ParsedOpenApi, hiddenNodes: Set<string>): LayoutResult {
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
    const w = SCHEMA_WIDTH
    const h = estimateSchemaHeight(schema)
    g.setNode(schema.name, { width: w, height: h })
    nodeWidthMap.set(schema.name, w)
    nodeHeightMap.set(schema.name, h)
  }

  for (const path of spec.paths) {
    if (hiddenNodes.has(path.id)) continue
    const w = PATH_WIDTH
    const h = estimatePathHeight(path.responseRefs.length)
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
      nodes.push({
        id: nodeId,
        type: 'schemaNode',
        position: {
          x: dagreNode.x - (nodeWidthMap.get(nodeId) ?? SCHEMA_WIDTH) / 2,
          y: dagreNode.y - (nodeHeightMap.get(nodeId) ?? 80) / 2,
        },
        data: { schema },
        style: { width: nodeWidthMap.get(nodeId) ?? SCHEMA_WIDTH },
      })
    } else if (isPath) {
      const path = spec.paths.find((p) => p.id === nodeId)!
      nodes.push({
        id: nodeId,
        type: 'pathNode',
        position: {
          x: dagreNode.x - (nodeWidthMap.get(nodeId) ?? PATH_WIDTH) / 2,
          y: dagreNode.y - (nodeHeightMap.get(nodeId) ?? PATH_HEIGHT) / 2,
        },
        data: { path, schemaMap: Object.fromEntries(schemaMap) },
        style: { width: nodeWidthMap.get(nodeId) ?? PATH_WIDTH },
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
    const propRefs = new Set(
      schema.properties.filter((p) => p.refTarget).map((p) => p.refTarget!)
    )

    // Per-property edges with specific handle
    for (const prop of schema.properties) {
      if (!prop.refTarget) continue
      if (hiddenNodes.has(prop.refTarget)) continue
      if (!schemaMap.has(prop.refTarget)) continue

      const edgeId = `${schema.name}-${prop.name}->${prop.refTarget}`
      if (propEdgeSet.has(edgeId)) continue
      propEdgeSet.add(edgeId)

      edges.push({
        id: edgeId,
        source: schema.name,
        target: prop.refTarget,
        sourceHandle: `source-${prop.name}`,
        targetHandle: 'target',
        type: 'smoothstep',
        animated: true,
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
        animated: true,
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
        animated: true,
        style: { stroke: '#22c55e', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed', color: '#22c55e' },
        label: 'body',
        labelStyle: { fontSize: 9, fill: '#22c55e' },
      })
    }

    for (const resp of path.responseRefs) {
      if (!resp.ref) continue
      if (!schemaMap.has(resp.ref)) continue
      if (hiddenNodes.has(resp.ref)) continue

      edges.push({
        id: `${path.id}-${resp.status}->${resp.ref}`,
        source: path.id,
        target: resp.ref,
        sourceHandle: `source-${resp.status}`,
        targetHandle: 'target',
        type: 'smoothstep',
        animated: true,
        style: { stroke: '#3b82f6', strokeWidth: 2 },
        markerEnd: { type: 'arrowclosed', color: '#3b82f6' },
        label: resp.status,
        labelStyle: { fontSize: 9, fill: '#3b82f6' },
      })
    }
  }

  return { nodes, edges }
}
