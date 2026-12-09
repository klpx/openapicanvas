import type { SpecFormat } from './spec-text'

export interface TextRange {
  start: number
  end: number
}

/** Locate `components.schemas.<name>` in raw JSON/YAML text. */
export function findDefinitionRange(
  text: string,
  format: SpecFormat,
  name: string,
): TextRange | null {
  return format === 'json'
    ? findJsonDefinition(text, name)
    : findYamlDefinition(text, name)
}

/** Locate `paths.<pathUrl>.<method>` in raw JSON/YAML text. */
export function findOperationRange(
  text: string,
  format: SpecFormat,
  pathUrl: string,
  method: string,
): TextRange | null {
  return format === 'json'
    ? findJsonOperation(text, pathUrl, method)
    : findYamlOperation(text, pathUrl, method)
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

interface JsonKeyMatch {
  keyStart: number
  keyEnd: number
  valueStart: number
  valueEnd: number
}

function skipJsonString(text: string, quoteIndex: number): number {
  let i = quoteIndex + 1
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === '"') return i + 1
    i++
  }
  return text.length
}

function matchJsonBrace(text: string, openIndex: number): number {
  let depth = 0
  let i = openIndex
  while (i < text.length) {
    const char = text[i]
    if (char === '"') {
      i = skipJsonString(text, i)
      continue
    }
    if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') {
      depth--
      if (depth === 0) return i
    }
    i++
  }
  return -1
}

/**
 * Find an object-valued key. `depthLevel` is the brace depth the key must be
 * at (1 for root keys, 0 for keys inside an object's content range, -1 = any).
 */
function findJsonKey(
  text: string,
  key: string,
  start: number,
  end: number,
  depthLevel: number,
): JsonKeyMatch | null {
  let depth = 0
  let i = start
  while (i < end) {
    const char = text[i]
    if (char === '"') {
      const keyStart = i
      const keyEnd = skipJsonString(text, i)
      let colon = keyEnd
      while (colon < end && /\s/.test(text[colon])) colon++
      if ((depthLevel < 0 || depth === depthLevel) && text[colon] === ':') {
        let parsed: string | null = null
        try {
          parsed = JSON.parse(text.slice(keyStart, keyEnd)) as string
        } catch {
          parsed = null
        }
        if (parsed === key) {
          let open = colon + 1
          while (open < end && /\s/.test(text[open])) open++
          if (text[open] === '{') {
            const close = matchJsonBrace(text, open)
            if (close >= 0) {
              return {
                keyStart,
                keyEnd,
                valueStart: open + 1,
                valueEnd: close,
              }
            }
          }
          return null
        }
      }
      i = keyEnd
      continue
    }
    if (char === '{' || char === '[') depth++
    else if (char === '}' || char === ']') depth--
    i++
  }
  return null
}

function findJsonDefinition(text: string, name: string): TextRange | null {
  const components = findJsonKey(text, 'components', 0, text.length, 1)
  if (components) {
    const schemas = findJsonKey(
      text,
      'schemas',
      components.valueStart,
      components.valueEnd,
      0,
    )
    if (schemas) {
      const target = findJsonKey(
        text,
        name,
        schemas.valueStart,
        schemas.valueEnd,
        0,
      )
      if (target) return { start: target.keyStart, end: target.keyEnd }
    }
  }
  const fallback = findJsonKey(text, name, 0, text.length, -1)
  return fallback ? { start: fallback.keyStart, end: fallback.keyEnd } : null
}

function findJsonOperation(
  text: string,
  pathUrl: string,
  method: string,
): TextRange | null {
  const paths = findJsonKey(text, 'paths', 0, text.length, 1)
  if (!paths) return null
  const pathKey = findJsonKey(
    text,
    pathUrl,
    paths.valueStart,
    paths.valueEnd,
    0,
  )
  if (!pathKey) return null
  const methodKey = findJsonKey(
    text,
    method.toLowerCase(),
    pathKey.valueStart,
    pathKey.valueEnd,
    0,
  )
  return methodKey
    ? { start: methodKey.keyStart, end: methodKey.keyEnd }
    : null
}

// ---------------------------------------------------------------------------
// YAML
// ---------------------------------------------------------------------------

interface YamlKey {
  name: string
  indent: number
  keyStart: number
  keyEnd: number
}

function scanYamlKeys(text: string): YamlKey[] {
  const keys: YamlKey[] = []
  const re = /^([ \t]*)((?:"(?:[^"\\]|\\.)*")|(?:'(?:[^']|'')*')|(?:[^#\n][^:\n]*?))[ \t]*:/gm
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    const indent = match[1].length
    const rawKey = match[2].trimEnd()
    if (!rawKey) continue
    const keyStart = match.index + indent
    const keyEnd = keyStart + rawKey.length
    let name = rawKey
    if (rawKey.startsWith('"') && rawKey.endsWith('"')) {
      try {
        name = JSON.parse(rawKey) as string
      } catch {
        name = rawKey.slice(1, -1)
      }
    } else if (rawKey.startsWith("'") && rawKey.endsWith("'")) {
      name = rawKey.slice(1, -1).replace(/''/g, "'")
    } else {
      name = rawKey.trim()
    }
    keys.push({ name, indent, keyStart, keyEnd })
  }
  return keys
}

function yamlBlockEnd(keys: YamlKey[], index: number, textLength: number): number {
  const indent = keys[index].indent
  for (let i = index + 1; i < keys.length; i++) {
    if (keys[i].indent <= indent) return keys[i].keyStart
  }
  return textLength
}

function findYamlDefinition(text: string, name: string): TextRange | null {
  const keys = scanYamlKeys(text)

  for (let c = 0; c < keys.length; c++) {
    if (keys[c].name !== 'components') continue
    const componentsEnd = yamlBlockEnd(keys, c, text.length)

    let schemasIndex = -1
    for (let i = c + 1; i < keys.length && keys[i].keyStart < componentsEnd; i++) {
      if (keys[i].name === 'schemas' && keys[i].indent > keys[c].indent) {
        schemasIndex = i
        break
      }
    }
    if (schemasIndex < 0) continue

    const schemasEnd = yamlBlockEnd(keys, schemasIndex, text.length)
    for (
      let i = schemasIndex + 1;
      i < keys.length && keys[i].keyStart < schemasEnd;
      i++
    ) {
      if (keys[i].name === name && keys[i].indent > keys[schemasIndex].indent) {
        return { start: keys[i].keyStart, end: keys[i].keyEnd }
      }
    }
  }

  // Fallback: first occurrence of the key anywhere in the document.
  const fallback = keys.find((key) => key.name === name)
  return fallback ? { start: fallback.keyStart, end: fallback.keyEnd } : null
}

function findYamlOperation(
  text: string,
  pathUrl: string,
  method: string,
): TextRange | null {
  const keys = scanYamlKeys(text)
  const methodName = method.toLowerCase()

  for (let p = 0; p < keys.length; p++) {
    if (keys[p].name !== 'paths') continue
    const pathsEnd = yamlBlockEnd(keys, p, text.length)

    let pathIndex = -1
    for (let i = p + 1; i < keys.length && keys[i].keyStart < pathsEnd; i++) {
      if (keys[i].name === pathUrl && keys[i].indent > keys[p].indent) {
        pathIndex = i
        break
      }
    }
    if (pathIndex < 0) continue

    const pathEnd = yamlBlockEnd(keys, pathIndex, text.length)
    for (
      let i = pathIndex + 1;
      i < keys.length && keys[i].keyStart < pathEnd;
      i++
    ) {
      if (
        keys[i].name.toLowerCase() === methodName &&
        keys[i].indent > keys[pathIndex].indent
      ) {
        return { start: keys[i].keyStart, end: keys[i].keyEnd }
      }
    }
  }
  return null
}
