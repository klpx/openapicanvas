/** Parsed property (non-ref, leaf) */
export interface SchemaProperty {
  name: string
  type: string
  required: boolean
  description?: string
  enum?: string[]
  format?: string
  nullable?: boolean
  /** JSON Schema `const`, stringified for display */
  constValue?: string
  /** Pretty-printed object/array `example` (2-space JSON) */
  exampleJson?: string
  /** If this property is itself a $ref, store the target name */
  refTarget?: string
  /** If this property is an array whose items are a $ref */
  arrayItemRef?: string
  /** Primitive item type for arrays (array<string> etc.) */
  arrayItemType?: string
  /** For inline object types, their nested properties */
  nestedProperties?: SchemaProperty[]
}

/** Parsed schema node – one per components/schemas entry */
export interface ParsedSchema {
  name: string
  type: string
  description?: string
  /** Enum values when the schema itself is an enum */
  enum?: string[]
  /** Pretty-printed object/array `example` (2-space JSON) */
  exampleJson?: string
  properties: SchemaProperty[]
  /** Names of other schemas this one directly references via $ref */
  refs: string[]
  /** Names of schemas and paths that reference this schema */
  inboundRefs: string[]
  /** Original raw schema (for inline expansion) */
  raw: Record<string, unknown>
}

/** A path parameter */
export interface PathParam {
  name: string
  in: string
  required: boolean
  schema: { type: string; refTarget?: string }
  description?: string
  /** Whether it is declared on the path item or on the operation */
  scope: 'path' | 'operation'
  /** Index inside the corresponding parameters array */
  index: number
  /** Set when the parameter is declared as a $ref to components.parameters */
  componentRef?: string
}

/** Parsed API endpoint */
export interface ParsedPath {
  id: string
  method: string
  path: string
  summary?: string
  description?: string
  tags?: string[]
  /** $ref target from requestBody */
  requestBodyRef?: string
  /** Response status → resolved schema ref */
  responseRefs: {
    status: string
    ref?: string
    type: string
    description?: string
    /** Set when the response is a $ref to components.responses */
    responseRef?: string
  }[]
  /** Effective parameters (path-level first, then operation-level) */
  params: PathParam[]
  /** All schema names this path references */
  refs: string[]
}

/** Top-level result after parsing an OpenAPI doc */
export interface ParsedOpenApi {
  title: string
  version: string
  schemas: ParsedSchema[]
  paths: ParsedPath[]
}

/**
 * Recursively parse properties from a raw properties object.
 */
function parseRawProperties(
  props: Record<string, unknown>,
  requiredList: string[],
): SchemaProperty[] {
  const result: SchemaProperty[] = []
  for (const [propName, propRaw] of Object.entries(props)) {
    const prop = propRaw as Record<string, unknown>
    const propRef = extractRef(prop)
    const propType = resolveType(prop)
    const rawConst = prop.const
    const constValue =
      rawConst === undefined
        ? undefined
        : typeof rawConst === 'string'
          ? (rawConst === '' ? '""' : rawConst)
          : JSON.stringify(rawConst)

    let exampleJson: string | undefined
    if (prop.example !== null && typeof prop.example === 'object') {
      try {
        exampleJson = JSON.stringify(prop.example, null, 2)
      } catch {
        exampleJson = undefined
      }
    }

    let arrayItemRef: string | undefined
    let arrayItemType: string | undefined
    const items = prop.items
    if (
      prop.type === 'array' &&
      items &&
      typeof items === 'object' &&
      !Array.isArray(items)
    ) {
      const item = items as Record<string, unknown>
      if (typeof item.$ref === 'string') arrayItemRef = shortRefName(item.$ref)
      else if (typeof item.type === 'string') arrayItemType = item.type
    }

    // Inline object with its own properties → parse nested
    let nestedProperties: SchemaProperty[] | undefined
    if (
      propType === 'object' &&
      prop.properties &&
      typeof prop.properties === 'object' &&
      !prop.$ref
    ) {
      const nestedRequired = Array.isArray(prop.required)
        ? (prop.required as string[])
        : []
      nestedProperties = parseRawProperties(
        prop.properties as Record<string, unknown>,
        nestedRequired,
      )
    }

    result.push({
      name: propName,
      type: propType,
      required: requiredList.includes(propName),
      description: typeof prop.description === 'string' ? prop.description : undefined,
      enum: Array.isArray(prop.enum) ? (prop.enum as string[]) : undefined,
      format: typeof prop.format === 'string' ? (prop.format as string) : undefined,
      nullable: prop.nullable === true,
      constValue,
      exampleJson,
      refTarget: propRef ?? undefined,
      arrayItemRef,
      arrayItemType,
      nestedProperties: nestedProperties && nestedProperties.length > 0
        ? nestedProperties
        : undefined,
    })
  }
  return result
}

/**
 * Parse an OpenAPI 3.x JSON object and extract component schemas + paths.
 */
export function parseOpenApi(doc: Record<string, unknown>): ParsedOpenApi {
  const info = (doc.info ?? {}) as Record<string, unknown>
  const components = (doc.components ?? {}) as Record<string, unknown>
  const schemas = (components.schemas ?? {}) as Record<string, unknown>

  const parsedSchemas: ParsedSchema[] = []

  for (const [name, raw] of Object.entries(schemas)) {
    const schema = raw as Record<string, unknown>
    const refs = extractRefs(schema)
    const type = resolveType(schema)
    const description = typeof schema.description === 'string' ? schema.description : undefined
    const required = Array.isArray(schema.required)
      ? (schema.required as string[])
      : []

    let exampleJson: string | undefined
    if (schema.example !== null && typeof schema.example === 'object') {
      try {
        exampleJson = JSON.stringify(schema.example, null, 2)
      } catch {
        exampleJson = undefined
      }
    }

    let properties: SchemaProperty[] = []

    if (schema.properties && typeof schema.properties === 'object') {
      properties = parseRawProperties(
        schema.properties as Record<string, unknown>,
        required,
      )
    } else if (schema.allOf && Array.isArray(schema.allOf)) {
      for (const item of schema.allOf) {
        const itemObj = item as Record<string, unknown>
        if (itemObj.properties && typeof itemObj.properties === 'object') {
          const allOfProps = parseRawProperties(
            itemObj.properties as Record<string, unknown>,
            required,
          )
          properties.push(...allOfProps)
        }
      }
    } else if (schema.oneOf && Array.isArray(schema.oneOf)) {
      for (const item of schema.oneOf) {
        const itemObj = item as Record<string, unknown>
        const itemRef = extractRef(itemObj)
        if (itemRef && !refs.includes(itemRef)) {
          refs.push(itemRef)
        }
      }
    }

    parsedSchemas.push({
      name,
      type,
      description,
      enum: Array.isArray(schema.enum)
        ? schema.enum.map((value) => String(value))
        : undefined,
      exampleJson,
      properties,
      refs,
      inboundRefs: [],
      raw: schema,
    })
  }

  // Parse paths
  const paths: ParsedPath[] = []
  const pathsObj = (doc.paths ?? {}) as Record<string, unknown>

  for (const [pathUrl, pathItem] of Object.entries(pathsObj)) {
    const item = pathItem as Record<string, unknown>
    for (const method of ['get', 'post', 'put', 'delete', 'patch', 'options', 'head']) {
      const operation = item[method] as Record<string, unknown> | undefined
      if (!operation) continue

      const operationId = typeof operation.operationId === 'string'
        ? operation.operationId
        : `${method}-${pathUrl.replace(/\//g, '-')}`

      const requestBodyRef = extractRequestBodyRef(doc, operation)
      const responseRefs = extractResponseRefs(doc, operation)
      const params = extractParams(doc, operation, item)

      const refs: string[] = []
      if (requestBodyRef) refs.push(requestBodyRef)
      for (const r of responseRefs) {
        if (r.ref) refs.push(r.ref)
      }
      // Also collect refs from parameters
      for (const p of params) {
        if (p.schema.refTarget) refs.push(p.schema.refTarget)
      }

      paths.push({
        id: operationId,
        method: method.toUpperCase(),
        path: pathUrl,
        summary: typeof operation.summary === 'string' ? operation.summary as string : undefined,
        description: typeof operation.description === 'string' ? operation.description as string : undefined,
        tags: Array.isArray(operation.tags) ? operation.tags as string[] : undefined,
        requestBodyRef,
        responseRefs,
        params,
        refs: [...new Set(refs)],
      })
    }
  }

  // Compute inbound refs: for each schema, which schemas & paths reference it
  for (const schema of parsedSchemas) {
    const inbound: string[] = []
    for (const other of parsedSchemas) {
      if (other.refs.includes(schema.name)) {
        inbound.push(other.name)
      }
    }
    for (const path of paths) {
      if (path.refs.includes(schema.name)) {
        inbound.push(path.id)
      }
    }
    schema.inboundRefs = inbound
  }

  return {
    title: (info.title as string) ?? 'Untitled API',
    version: (info.version as string) ?? '0.0.0',
    schemas: parsedSchemas,
    paths,
  }
}

/** Resolve a local JSON pointer ("#/components/...") against the document. */
function resolveLocalRef(
  doc: Record<string, unknown>,
  ref: string,
): Record<string, unknown> | undefined {
  if (!ref.startsWith('#/')) return undefined
  let current: unknown = doc
  for (const rawPart of ref.slice(2).split('/')) {
    const part = rawPart.replace(/~1/g, '/').replace(/~0/g, '~')
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return undefined
    }
    current = (current as Record<string, unknown>)[part]
  }
  return current && typeof current === 'object' && !Array.isArray(current)
    ? (current as Record<string, unknown>)
    : undefined
}

/** Follow component $refs (responses, requestBodies, parameters) up to 5 hops. */
function deref(
  doc: Record<string, unknown>,
  raw: Record<string, unknown>,
): { object: Record<string, unknown>; componentRef?: string } {
  let object = raw
  let componentRef: string | undefined
  for (let i = 0; i < 5; i++) {
    const ref = object.$ref
    if (typeof ref !== 'string' || !ref.startsWith('#/components/')) break
    if (!componentRef) componentRef = shortRefName(ref)
    const next = resolveLocalRef(doc, ref)
    if (!next) break
    object = next
  }
  return { object, componentRef }
}

function extractRequestBodyRef(
  doc: Record<string, unknown>,
  op: Record<string, unknown>,
): string | undefined {
  const raw = op.requestBody as Record<string, unknown> | undefined
  if (!raw) return undefined
  const { object: rb } = deref(doc, raw)
  if (!rb.content) return undefined
  const content = rb.content as Record<string, unknown>
  const jsonMedia = content['application/json'] as Record<string, unknown> | undefined
    ?? Object.values(content)[0] as Record<string, unknown> | undefined
  if (!jsonMedia?.schema) return undefined
  const schema = jsonMedia.schema as Record<string, unknown>
  if (schema.$ref) return shortRefName(String(schema.$ref))
  return undefined
}

function extractResponseRefs(
  doc: Record<string, unknown>,
  op: Record<string, unknown>,
): {
  status: string
  ref?: string
  type: string
  description?: string
  responseRef?: string
}[] {
  const responses = op.responses as Record<string, unknown> | undefined
  if (!responses) return []
  const result: {
    status: string
    ref?: string
    type: string
    description?: string
    responseRef?: string
  }[] = []
  for (const [status, respObj] of Object.entries(responses)) {
    const raw = respObj as Record<string, unknown>
    // Responses are commonly declared as $ref to components.responses.
    const { object: resp, componentRef } = deref(doc, raw)
    const description =
      typeof resp.description === 'string' ? resp.description : undefined
    const content = resp.content as Record<string, unknown> | undefined
    if (!content) {
      result.push({ status, type: 'void', description, responseRef: componentRef })
      continue
    }
    const jsonMedia = content['application/json'] as Record<string, unknown> | undefined
      ?? Object.values(content)[0] as Record<string, unknown> | undefined
    if (!jsonMedia?.schema) {
      result.push({ status, type: 'void', description, responseRef: componentRef })
      continue
    }
    const schema = jsonMedia.schema as Record<string, unknown>
    if (schema.$ref && typeof schema.$ref === 'string') {
      result.push({
        status,
        ref: shortRefName(schema.$ref),
        type: 'ref',
        description,
        responseRef: componentRef,
      })
    } else if (schema.type === 'array' && schema.items) {
      const items = schema.items as Record<string, unknown>
      if (items.$ref && typeof items.$ref === 'string') {
        result.push({
          status,
          ref: shortRefName(items.$ref),
          type: 'array',
          description,
          responseRef: componentRef,
        })
      } else {
        result.push({
          status,
          type: `array<${items.type ?? 'unknown'}>`,
          description,
          responseRef: componentRef,
        })
      }
    } else {
      result.push({
        status,
        type: (schema.type as string) ?? 'object',
        description,
        responseRef: componentRef,
      })
    }
  }
  return result
}

function extractParams(
  doc: Record<string, unknown>,
  op: Record<string, unknown>,
  pathItem: Record<string, unknown>,
): PathParam[] {
  const params: PathParam[] = []
  const opParams = Array.isArray(op.parameters) ? op.parameters as Record<string, unknown>[] : []
  const pathParams = Array.isArray(pathItem.parameters) ? pathItem.parameters as Record<string, unknown>[] : []

  function addParam(raw: Record<string, unknown>, scope: 'path' | 'operation', index: number) {
    const { object: p, componentRef } = deref(doc, raw)
    const pschema = p.schema as Record<string, unknown> | undefined
    params.push({
      name: String(p.name ?? ''),
      in: String(p.in ?? 'query'),
      required: p.required === true,
      schema: {
        type: pschema?.type as string ?? 'string',
        refTarget: pschema?.$ref ? shortRefName(String(pschema.$ref)) : undefined,
      },
      description: typeof p.description === 'string' ? p.description as string : undefined,
      scope,
      index,
      componentRef,
    })
  }

  pathParams.forEach((p, index) => addParam(p, 'path', index))
  opParams.forEach((p, index) => addParam(p, 'operation', index))
  return params
}

/** Resolve the "type" of a schema for display */
function resolveType(schema: Record<string, unknown>): string {
  if (schema.$ref) return '$ref'
  if (schema.allOf) return 'allOf'
  if (schema.oneOf) return 'oneOf'
  if (schema.anyOf) return 'anyOf'
  if (schema.enum) return 'enum'
  if (schema.type === 'array' && schema.items) {
    const items = schema.items as Record<string, unknown>
    const ref = items.$ref ? shortRefName(String(items.$ref)) : items.type
    return `array<${ref ?? 'unknown'}>`
  }
  return (schema.type as string) ?? 'object'
}

/** Extract a single $ref from a schema object, return the short name */
function extractRef(schema: Record<string, unknown>): string | null {
  if (schema.$ref && typeof schema.$ref === 'string') {
    return shortRefName(schema.$ref)
  }
  return null
}

/** Collect all $ref targets from a schema (recursively for allOf/oneOf/items) */
function extractRefs(schema: Record<string, unknown>): string[] {
  const refs = new Set<string>()
  function walk(obj: Record<string, unknown>) {
    if (obj.$ref && typeof obj.$ref === 'string') {
      refs.add(shortRefName(obj.$ref))
    }
    if (obj.items && typeof obj.items === 'object') {
      walk(obj.items as Record<string, unknown>)
    }
    for (const arrKey of ['allOf', 'oneOf', 'anyOf']) {
      if (Array.isArray(obj[arrKey])) {
        for (const item of obj[arrKey] as Record<string, unknown>[]) {
          walk(item)
        }
      }
    }
    if (obj.properties && typeof obj.properties === 'object') {
      for (const v of Object.values(obj.properties as Record<string, unknown>)) {
        walk(v as Record<string, unknown>)
      }
    }
    if (obj.additionalProperties && typeof obj.additionalProperties === 'object') {
      walk(obj.additionalProperties as Record<string, unknown>)
    }
  }
  walk(schema)
  return [...refs]
}

/** Extract the last segment of a $ref path: "#/components/schemas/Pet" → "Pet" */
export function shortRefName(ref: string): string {
  const parts = ref.split('/')
  return parts[parts.length - 1] ?? ref
}
