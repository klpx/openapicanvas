import { load as yamlLoad, dump as yamlDump } from 'js-yaml'

export type SpecFormat = 'json' | 'yaml'

export interface ParsedSpecText {
  doc: Record<string, unknown>
  format: SpecFormat
}

function asDocument(parsed: unknown): Record<string, unknown> | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  return parsed as Record<string, unknown>
}

/**
 * Parse spec text, trying the hinted format first and the other one as a
 * fallback (JSON is a subset of YAML, so this covers most real-world files).
 */
export function parseSpecText(text: string, hint?: SpecFormat | null): ParsedSpecText {
  const trimmed = text.trimStart()
  const inferred: SpecFormat =
    trimmed.startsWith('{') || trimmed.startsWith('[') ? 'json' : 'yaml'
  const primary = hint ?? inferred
  const order: SpecFormat[] = primary === 'json' ? ['json', 'yaml'] : ['yaml', 'json']

  let lastError: unknown = new Error('Spec is empty')
  for (const format of order) {
    try {
      const parsed =
        format === 'json' ? JSON.parse(text) : yamlLoad(text)
      const doc = asDocument(parsed)
      if (doc) return { doc, format }
      lastError = new Error('Spec root must be an object')
    } catch (err) {
      lastError = err
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Invalid JSON/YAML')
}

/** Throw when the document is not an OpenAPI/Swagger document. */
export function assertOpenApiDoc(doc: Record<string, unknown>): void {
  if (!doc.openapi && !doc.swagger) {
    throw new Error(
      'Not a valid OpenAPI spec (missing "openapi" or "swagger" field)',
    )
  }
}

/** Serialize a document as JSON or YAML. */
export function serializeDoc(
  doc: Record<string, unknown>,
  format: SpecFormat,
): string {
  if (format === 'json') return `${JSON.stringify(doc, null, 2)}\n`
  return yamlDump(doc, { lineWidth: 120, noRefs: true })
}

/** Pretty-print spec text in the given format. Throws when the text is invalid. */
export function formatSpecText(text: string, format: SpecFormat): string {
  const { doc } = parseSpecText(text)
  return serializeDoc(doc, format)
}
