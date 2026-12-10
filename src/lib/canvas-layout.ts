export interface CanvasPoint {
  x: number
  y: number
}

export interface CanvasViewport {
  x: number
  y: number
  zoom: number
}

export interface CanvasLayout {
  version: 1
  positions: Record<string, CanvasPoint>
  viewport?: CanvasViewport
}

export function emptyLayout(): CanvasLayout {
  return { version: 1, positions: {} }
}

export function schemaLayoutKey(name: string): string {
  return `schema:${name}`
}

export function operationLayoutKey(pathUrl: string, method: string): string {
  return `operation:${method.toUpperCase()} ${pathUrl}`
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Parse and sanitize a layout sidecar; returns null when it is unusable. */
export function parseCanvasLayout(text: string | null | undefined): CanvasLayout | null {
  if (!text) return null
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const record = raw as Record<string, unknown>

  const positions: Record<string, CanvasPoint> = {}
  if (
    record.positions &&
    typeof record.positions === 'object' &&
    !Array.isArray(record.positions)
  ) {
    for (const [key, value] of Object.entries(
      record.positions as Record<string, unknown>,
    )) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const point = value as Record<string, unknown>
      if (isFiniteNumber(point.x) && isFiniteNumber(point.y)) {
        positions[key] = { x: point.x, y: point.y }
      }
    }
  }

  let viewport: CanvasViewport | undefined
  if (
    record.viewport &&
    typeof record.viewport === 'object' &&
    !Array.isArray(record.viewport)
  ) {
    const vp = record.viewport as Record<string, unknown>
    if (
      isFiniteNumber(vp.x) &&
      isFiniteNumber(vp.y) &&
      isFiniteNumber(vp.zoom) &&
      vp.zoom > 0
    ) {
      viewport = { x: vp.x, y: vp.y, zoom: vp.zoom }
    }
  }

  return { version: 1, positions, viewport }
}
