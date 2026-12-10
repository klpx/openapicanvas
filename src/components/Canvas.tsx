import { useCallback, useEffect, useMemo, useRef } from 'react'
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  useNodesState,
  useEdgesState,
  useReactFlow,
  type Node,
  type Viewport,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'

import SchemaNode from '@/components/SchemaNode'
import PathNode from '@/components/PathNode'
import {
  SpecEditingProvider,
  type EditDocFn,
} from '@/components/spec-editing'
import { buildLayout } from '@/lib/layout-engine'
import type { ParsedOpenApi } from '@/lib/openapi-parser'
import type { CanvasPoint } from '@/lib/canvas-layout'

const nodeTypes = {
  schemaNode: SchemaNode,
  pathNode: PathNode,
}

const noopEditDoc: EditDocFn = () => {}

interface CanvasProps {
  spec: ParsedOpenApi | null
  hiddenNodes: Set<string>
  onToggleHidden: (id: string) => void
  editable?: boolean
  editDoc?: EditDocFn
  canRevealSource?: boolean
  onRevealInSource?: (schemaName: string) => void
  onRevealOperationInSource?: (pathUrl: string, method: string) => void
  /** Saved node positions from the layout sidecar. */
  positions?: Record<string, CanvasPoint>
  /** Viewport to restore once (from the layout sidecar). */
  restoreViewport?: Viewport | null
  onNodePositionChange?: (layoutKey: string, position: CanvasPoint) => void
  onViewportChange?: (viewport: Viewport) => void
}

export default function Canvas({
  spec,
  hiddenNodes,
  onToggleHidden,
  editable = false,
  editDoc = noopEditDoc,
  canRevealSource = false,
  onRevealInSource,
  onRevealOperationInSource,
  positions,
  restoreViewport,
  onNodePositionChange,
  onViewportChange,
}: CanvasProps) {
  const reactFlowInstance = useReactFlow()
  const nodesRef = useRef<Node[]>([])
  const pendingFitRef = useRef<string[] | null>(null)
  const appliedViewportRef = useRef<Viewport | null>(null)
  const userMovedRef = useRef(false)

  const editingValue = useMemo(
    () => ({
      enabled: editable,
      editDoc,
      schemaNames: spec ? spec.schemas.map((schema) => schema.name) : [],
      canRevealSource,
      revealInSource: onRevealInSource ?? (() => {}),
      revealOperationInSource: onRevealOperationInSource ?? (() => {}),
    }),
    [
      editable,
      editDoc,
      spec,
      canRevealSource,
      onRevealInSource,
      onRevealOperationInSource,
    ],
  )

  const initialLayout = useMemo(() => {
    if (!spec) return { nodes: [], edges: [] }
    return buildLayout(spec, hiddenNodes, { editable, positions })
  }, [spec, hiddenNodes, editable, positions])

  const [nodes, setNodes, onNodesChange] = useNodesState(initialLayout.nodes as Node[])
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialLayout.edges)

  // Keep ref in sync
  useEffect(() => {
    nodesRef.current = nodes
  }, [nodes])

  // After layout rebuild, check if there's a pending fit
  useEffect(() => {
    const pending = pendingFitRef.current
    if (!pending || pending.length === 0) return
    // Check that all pending node IDs are now in the visible nodes
    const nodeIds = new Set(nodes.map((n) => n.id))
    const allVisible = pending.every((id) => nodeIds.has(id))
    if (!allVisible) return
    pendingFitRef.current = null

    setNodes((nds) =>
      nds.map((n) => ({
        ...n,
        selected: pending.includes(n.id),
      })),
    )

    requestAnimationFrame(() => {
      reactFlowInstance.fitView({
        nodes: pending.map((id) => ({ id })),
        duration: 400,
        padding: 0.6,
        maxZoom: 1.5,
      })
    })
  }, [nodes, setNodes, reactFlowInstance])

  // Rebuild layout when spec or hiddenNodes change
  useEffect(() => {
    if (!spec) {
      setNodes([])
      setEdges([])
      return
    }
    const layout = buildLayout(spec, hiddenNodes, { editable, positions })
    setNodes(layout.nodes as Node[])
    setEdges(layout.edges)
  }, [spec, hiddenNodes, editable, positions, setNodes, setEdges])

  // Restore the saved viewport once per layout load.
  useEffect(() => {
    if (!restoreViewport) return
    if (appliedViewportRef.current === restoreViewport) return
    const timer = window.setTimeout(() => {
      void reactFlowInstance.setViewport(restoreViewport)
      appliedViewportRef.current = restoreViewport
    }, 50)
    return () => window.clearTimeout(timer)
  }, [restoreViewport, reactFlowInstance])

  // Listen for focus-schema event (single node — also unhides if hidden)
  useEffect(() => {
    function handleFocusSchema(e: Event) {
      const targetId = (e as CustomEvent).detail as string
      // Unhide if hidden
      if (hiddenNodes.has(targetId)) {
        onToggleHidden(targetId)
        // Layout will rebuild, then we fit via pendingFitRef
        pendingFitRef.current = [targetId]
        return
      }
      const targetNode = nodesRef.current.find((n) => n.id === targetId)
      if (!targetNode) return

      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          selected: n.id === targetId,
        })),
      )

      requestAnimationFrame(() => {
        reactFlowInstance.fitView({
          nodes: [{ id: targetId }],
          duration: 400,
          padding: 0.6,
          maxZoom: 1.5,
        })
      })
    }
    window.addEventListener('focus-schema', handleFocusSchema)
    return () => window.removeEventListener('focus-schema', handleFocusSchema)
  }, [setNodes, reactFlowInstance, hiddenNodes, onToggleHidden])

  // Listen for fit-to-nodes event ("referenced by" button)
  useEffect(() => {
    function handleFitToNodes(e: Event) {
      const { nodeIds } = (e as CustomEvent).detail as { nodeIds: string[] }
      // Unhide any hidden nodes from the list
      let anyHidden = false
      for (const id of nodeIds) {
        if (hiddenNodes.has(id)) {
          onToggleHidden(id)
          anyHidden = true
        }
      }
      if (anyHidden) {
        // Layout will rebuild — defer the fit to the pendingFitRef effect
        pendingFitRef.current = nodeIds
        return
      }
      // All visible — fit immediately
      const visible = nodeIds.filter((id) =>
        nodesRef.current.some((n) => n.id === id),
      )
      if (visible.length === 0) return

      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          selected: visible.includes(n.id),
        })),
      )

      requestAnimationFrame(() => {
        reactFlowInstance.fitView({
          nodes: visible.map((id) => ({ id })),
          duration: 400,
          padding: 0.6,
          maxZoom: 1.5,
        })
      })
    }
    window.addEventListener('fit-to-nodes', handleFitToNodes)
    return () => window.removeEventListener('fit-to-nodes', handleFitToNodes)
  }, [setNodes, reactFlowInstance, hiddenNodes, onToggleHidden])

  const onNodeClick = useCallback(
    (_event: React.MouseEvent, node: Node) => {
      setNodes((nds) =>
        nds.map((n) => ({
          ...n,
          data: { ...n.data },
          selected: n.id === node.id,
        })),
      )
    },
    [setNodes],
  )

  if (!spec) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-muted/30">
        <div className="text-center text-muted-foreground">
          <div className="text-4xl mb-3">📄</div>
          <p className="text-lg font-medium">No schema loaded</p>
          <p className="text-sm mt-1">
            Upload an OpenAPI spec in the sidebar to get started.
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full w-full">
      <SpecEditingProvider value={editingValue}>
        <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onNodeClick={onNodeClick}
        onNodeDragStop={(_event, node) => {
          const layoutKey = node.data.layoutKey
          if (typeof layoutKey === 'string') {
            onNodePositionChange?.(layoutKey, node.position)
          }
        }}
        onMoveStart={(event) => {
          userMovedRef.current = Boolean(event)
        }}
        onMoveEnd={(_event, viewport) => {
          if (!userMovedRef.current) return
          userMovedRef.current = false
          onViewportChange?.(viewport)
        }}
        nodeTypes={nodeTypes}
        fitView={!restoreViewport}
        fitViewOptions={{ padding: 0.3 }}
        onInit={(instance) => {
          if (restoreViewport) {
            void instance.setViewport(restoreViewport)
          }
        }}
        minZoom={0.1}
        maxZoom={2}
        defaultEdgeOptions={{
          type: 'smoothstep',
          style: { stroke: '#a855f7', strokeWidth: 2 },
        }}
      >
        <Background color="#e5e5e5" gap={20} />
        <Controls />
        <MiniMap
          nodeStrokeWidth={2}
          pannable
          zoomable
          style={{ backgroundColor: 'hsl(var(--card))', border: '1px solid hsl(var(--border))' }}
        />
      </ReactFlow>
      </SpecEditingProvider>
    </div>
  )
}
