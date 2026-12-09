/**
 * Pure mutation helpers for an OpenAPI document (plain JSON object).
 * Callers are expected to pass a clone; every helper mutates it in place and
 * throws an Error with a human-readable message when the edit is impossible.
 */

export type JsonObject = Record<string, unknown>

export const SCHEMA_REF_PREFIX = '#/components/schemas/'

export function schemaRef(name: string): string {
  return `${SCHEMA_REF_PREFIX}${name}`
}

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function ensureObject(parent: JsonObject, key: string): JsonObject {
  const current = parent[key]
  if (isObject(current)) return current
  const next: JsonObject = {}
  parent[key] = next
  return next
}

function setOrDelete(obj: JsonObject, key: string, value: string): void {
  const trimmed = value.trim()
  if (trimmed) obj[key] = trimmed
  else delete obj[key]
}

function getSchemas(doc: JsonObject): JsonObject {
  return ensureObject(ensureObject(doc, 'components'), 'schemas')
}

/** Resolve a local JSON pointer ("#/components/...") against the document. */
function resolveLocalRef(doc: JsonObject, ref: string): JsonObject | null {
  if (!ref.startsWith('#/')) return null
  let current: unknown = doc
  for (const rawPart of ref.slice(2).split('/')) {
    const part = rawPart.replace(/~1/g, '/').replace(/~0/g, '~')
    if (!current || typeof current !== 'object' || Array.isArray(current)) {
      return null
    }
    current = (current as JsonObject)[part]
  }
  return isObject(current) ? current : null
}

/** Follow component $refs (responses / requestBodies) up to 5 hops. */
function derefObject(doc: JsonObject, raw: JsonObject): JsonObject {
  let current = raw
  for (let i = 0; i < 5; i++) {
    const ref = current.$ref
    if (typeof ref !== 'string') return current
    const next = resolveLocalRef(doc, ref)
    if (!next) throw new Error(`Cannot resolve $ref "${ref}" for editing`)
    current = next
  }
  return current
}

/** Prefer an existing media type so examples/problem+json are preserved. */
function mediaTypeKey(content: JsonObject): string {
  if (isObject(content['application/json'])) return 'application/json'
  return Object.keys(content)[0] ?? 'application/json'
}

function getSchemaObject(doc: JsonObject, name: string): JsonObject {
  const schema = getSchemas(doc)[name]
  if (!isObject(schema)) throw new Error(`Schema "${name}" not found`)
  return schema
}

function getOperation(
  doc: JsonObject,
  pathUrl: string,
  method: string,
): JsonObject {
  const paths = doc.paths
  if (!isObject(paths)) throw new Error('The document has no "paths" object')
  const pathItem = paths[pathUrl]
  if (!isObject(pathItem)) throw new Error(`Path "${pathUrl}" not found`)
  const operation = pathItem[method.toLowerCase()]
  if (!isObject(operation)) {
    throw new Error(`Operation ${method.toUpperCase()} ${pathUrl} not found`)
  }
  return operation
}

function replaceRefs(value: unknown, oldRef: string, newRef: string): void {
  if (Array.isArray(value)) {
    for (const item of value) replaceRefs(item, oldRef, newRef)
    return
  }
  if (!isObject(value)) return
  if (value.$ref === oldRef) value.$ref = newRef
  for (const child of Object.values(value)) replaceRefs(child, oldRef, newRef)
}

function countRefs(value: unknown, ref: string): number {
  if (Array.isArray(value)) {
    return value.reduce((sum, item) => sum + countRefs(item, ref), 0)
  }
  if (!isObject(value)) return 0
  let count = value.$ref === ref ? 1 : 0
  for (const child of Object.values(value)) count += countRefs(child, ref)
  return count
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

export function renameSchema(
  doc: JsonObject,
  oldName: string,
  newName: string,
): void {
  const name = newName.trim()
  if (!name) throw new Error('Schema name cannot be empty')
  if (name === oldName) return

  const schemas = getSchemas(doc)
  if (!(oldName in schemas)) throw new Error(`Schema "${oldName}" not found`)
  if (name in schemas) throw new Error(`Schema "${name}" already exists`)

  const next: JsonObject = {}
  for (const [key, value] of Object.entries(schemas)) {
    next[key === oldName ? name : key] = value
  }
  doc.components = { ...(isObject(doc.components) ? doc.components : {}), schemas: next }
  replaceRefs(doc, schemaRef(oldName), schemaRef(name))
}

export function addSchema(doc: JsonObject, baseName = 'NewSchema'): string {
  const schemas = getSchemas(doc)
  let name = baseName
  let i = 2
  while (name in schemas) name = `${baseName}${i++}`
  schemas[name] = { type: 'object', properties: {} }
  return name
}

export function deleteSchema(doc: JsonObject, name: string): void {
  const refs = countRefs(doc, schemaRef(name))
  if (refs > 0) {
    throw new Error(
      `Cannot delete "${name}": it is still referenced ${refs} time${refs === 1 ? '' : 's'}`,
    )
  }
  const schemas = getSchemas(doc)
  delete schemas[name]
}

export function setSchemaDescription(
  doc: JsonObject,
  name: string,
  description: string,
): void {
  setOrDelete(getSchemaObject(doc, name), 'description', description)
}

export interface PropertyPatch {
  name?: string
  description?: string
  required?: boolean
  type?: string
  format?: string
  enumValues?: string[] | null
  nullable?: boolean
  /** Schema name to reference. `null` removes the $ref. */
  ref?: string | null
}

export function updateSchemaProperty(
  doc: JsonObject,
  schemaName: string,
  propName: string,
  patch: PropertyPatch,
): void {
  const schema = getSchemaObject(doc, schemaName)
  const props = ensureObject(schema, 'properties')
  const prop = props[propName]
  if (!isObject(prop)) {
    throw new Error(`Property "${propName}" not found in schema "${schemaName}"`)
  }

  let finalName = propName
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new Error('Property name cannot be empty')
    if (name !== propName && name in props) {
      throw new Error(`Property "${name}" already exists in "${schemaName}"`)
    }
    finalName = name
  }

  if (patch.ref !== undefined) {
    if (patch.ref) {
      prop.$ref = schemaRef(patch.ref)
      delete prop.type
      delete prop.items
    } else {
      delete prop.$ref
    }
  }

  if (patch.type !== undefined) {
    const type = patch.type.trim()
    if (type) {
      delete prop.$ref
      prop.type = type
      if (type === 'array' && !isObject(prop.items)) {
        prop.items = { type: 'string' }
      } else if (type !== 'array') {
        delete prop.items
      }
    } else {
      delete prop.type
    }
  }

  if (patch.description !== undefined) setOrDelete(prop, 'description', patch.description)
  if (patch.format !== undefined) setOrDelete(prop, 'format', patch.format)
  if (patch.enumValues !== undefined) {
    if (patch.enumValues && patch.enumValues.length > 0) {
      prop.enum = [...patch.enumValues]
    } else {
      delete prop.enum
    }
  }
  if (patch.nullable !== undefined) {
    if (patch.nullable) prop.nullable = true
    else delete prop.nullable
  }

  if (patch.required !== undefined || finalName !== propName) {
    const required = Array.isArray(schema.required)
      ? schema.required.filter((value): value is string => typeof value === 'string')
      : []
    const set = new Set(required.map((name) => (name === propName ? finalName : name)))
    if (patch.required === true) set.add(finalName)
    if (patch.required === false) set.delete(finalName)
    const nextRequired = [...set]
    if (nextRequired.length > 0) schema.required = nextRequired
    else delete schema.required
  }

  if (finalName !== propName) {
    const next: JsonObject = {}
    for (const [key, value] of Object.entries(props)) {
      next[key === propName ? finalName : key] = value
    }
    schema.properties = next
  }
}

export function addSchemaProperty(doc: JsonObject, schemaName: string): string {
  const schema = getSchemaObject(doc, schemaName)
  const props = ensureObject(schema, 'properties')
  let name = 'newProperty'
  let i = 2
  while (name in props) name = `newProperty${i++}`
  props[name] = { type: 'string' }
  return name
}

export function deleteSchemaProperty(
  doc: JsonObject,
  schemaName: string,
  propName: string,
): void {
  const schema = getSchemaObject(doc, schemaName)
  const props = ensureObject(schema, 'properties')
  if (!(propName in props)) return
  delete props[propName]
  if (Array.isArray(schema.required)) {
    const next = schema.required.filter(
      (value) => typeof value === 'string' && value !== propName,
    )
    if (next.length > 0) schema.required = next
    else delete schema.required
  }
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export interface OperationPatch {
  summary?: string
  description?: string
  tags?: string[]
}

export function updateOperation(
  doc: JsonObject,
  pathUrl: string,
  method: string,
  patch: OperationPatch,
): void {
  const operation = getOperation(doc, pathUrl, method)
  if (patch.summary !== undefined) setOrDelete(operation, 'summary', patch.summary)
  if (patch.description !== undefined) {
    setOrDelete(operation, 'description', patch.description)
  }
  if (patch.tags !== undefined) {
    const tags = patch.tags.map((tag) => tag.trim()).filter(Boolean)
    if (tags.length > 0) operation.tags = tags
    else delete operation.tags
  }
}

export function moveOperation(
  doc: JsonObject,
  oldPath: string,
  oldMethod: string,
  newPath: string,
  newMethod: string,
): void {
  const path = newPath.trim()
  if (!path.startsWith('/')) throw new Error('Path must start with "/"')
  const method = newMethod.toLowerCase()
  const previousMethod = oldMethod.toLowerCase()
  if (path === oldPath && method === previousMethod) return

  const paths = doc.paths
  if (!isObject(paths)) throw new Error('The document has no "paths" object')
  const oldItem = paths[oldPath]
  if (!isObject(oldItem)) throw new Error(`Path "${oldPath}" not found`)
  const operation = oldItem[previousMethod]
  if (!isObject(operation)) {
    throw new Error(`Operation ${oldMethod.toUpperCase()} ${oldPath} not found`)
  }

  const targetItem = paths[path]
  if (isObject(targetItem) && isObject(targetItem[method])) {
    throw new Error(`"${method.toUpperCase()} ${path}" already exists`)
  }

  delete oldItem[previousMethod]
  if (Object.keys(oldItem).length === 0) delete paths[oldPath]

  const target = isObject(targetItem) ? targetItem : ensureObject(paths, path)
  target[method] = operation
}

export function deleteOperation(
  doc: JsonObject,
  pathUrl: string,
  method: string,
): void {
  const paths = doc.paths
  if (!isObject(paths)) throw new Error('The document has no "paths" object')
  const pathItem = paths[pathUrl]
  if (!isObject(pathItem)) throw new Error(`Path "${pathUrl}" not found`)
  delete pathItem[method.toLowerCase()]
  if (Object.keys(pathItem).length === 0) delete paths[pathUrl]
}

export function setRequestBodyRef(
  doc: JsonObject,
  pathUrl: string,
  method: string,
  refName: string | null,
): void {
  const operation = getOperation(doc, pathUrl, method)
  if (!refName) {
    delete operation.requestBody
    return
  }

  const raw = operation.requestBody
  if (isObject(raw)) {
    // If the operation uses components.requestBodies, edit that shared object
    // instead of writing content next to its $ref.
    const target = derefObject(doc, raw)
    const content = isObject(target.content) ? target.content : {}
    const key = mediaTypeKey(content)
    const media = isObject(content[key]) ? content[key] : {}
    media.schema = { $ref: schemaRef(refName) }
    content[key] = media
    target.content = content
    return
  }

  operation.requestBody = {
    required: true,
    content: {
      'application/json': { schema: { $ref: schemaRef(refName) } },
    },
  }
}

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

function getResponses(operation: JsonObject): JsonObject {
  return ensureObject(operation, 'responses')
}

export function addResponse(
  doc: JsonObject,
  pathUrl: string,
  method: string,
): string {
  const responses = getResponses(getOperation(doc, pathUrl, method))
  const candidates = ['200', '201', '204', '400', '404', '500', 'default']
  let status = candidates.find((candidate) => !(candidate in responses))
  if (!status) {
    let i = 1
    while (`status${i}` in responses) i++
    status = `status${i}`
  }
  responses[status] = { description: 'OK' }
  return status
}

export interface ResponsePatch {
  status?: string
  description?: string
  /** Schema name to reference. `null` removes the response body. */
  ref?: string | null
}

export function updateResponse(
  doc: JsonObject,
  pathUrl: string,
  method: string,
  oldStatus: string,
  patch: ResponsePatch,
): void {
  const operation = getOperation(doc, pathUrl, method)
  const responses = getResponses(operation)
  const response = responses[oldStatus]
  if (!isObject(response)) throw new Error(`Response "${oldStatus}" not found`)

  let finalStatus = oldStatus
  if (patch.status !== undefined) {
    const status = patch.status.trim()
    if (!status) throw new Error('Status code cannot be empty')
    if (status !== oldStatus && status in responses) {
      throw new Error(`Response "${status}" already exists`)
    }
    finalStatus = status
  }

  // Follow components.responses refs so the shared response is edited rather
  // than adding fields next to its $ref.
  const target =
    patch.description !== undefined || patch.ref !== undefined
      ? derefObject(doc, response)
      : response

  if (patch.description !== undefined) {
    target.description = patch.description.trim()
  }

  if (patch.ref !== undefined) {
    if (patch.ref) {
      const content = isObject(target.content) ? target.content : {}
      const key = mediaTypeKey(content)
      const media = isObject(content[key]) ? content[key] : {}
      media.schema = { $ref: schemaRef(patch.ref) }
      content[key] = media
      target.content = content
    } else {
      delete target.content
    }
  }

  if (finalStatus !== oldStatus) {
    const next: JsonObject = {}
    for (const [key, value] of Object.entries(responses)) {
      next[key === oldStatus ? finalStatus : key] = value
    }
    operation.responses = next
  }
}

export function deleteResponse(
  doc: JsonObject,
  pathUrl: string,
  method: string,
  status: string,
): void {
  const responses = getResponses(getOperation(doc, pathUrl, method))
  delete responses[status]
}

// ---------------------------------------------------------------------------
// Parameters (operation-level only; path-level parameters stay read-only)
// ---------------------------------------------------------------------------

function getOperationParameters(
  operation: JsonObject,
  create: boolean,
): JsonObject[] {
  if (!Array.isArray(operation.parameters)) {
    if (!create) throw new Error('The operation has no parameters array')
    operation.parameters = []
  }
  return operation.parameters as JsonObject[]
}

export interface ParameterPatch {
  name?: string
  in?: string
  required?: boolean
  type?: string
  ref?: string | null
}

export function addParameter(
  doc: JsonObject,
  pathUrl: string,
  method: string,
): number {
  const params = getOperationParameters(getOperation(doc, pathUrl, method), true)
  let name = 'parameter'
  let i = 2
  while (params.some((param) => isObject(param) && param.name === name)) {
    name = `parameter${i++}`
  }
  params.push({
    name,
    in: 'query',
    required: false,
    schema: { type: 'string' },
  })
  return params.length - 1
}

export function updateParameter(
  doc: JsonObject,
  pathUrl: string,
  method: string,
  index: number,
  patch: ParameterPatch,
): void {
  const params = getOperationParameters(getOperation(doc, pathUrl, method), false)
  const param = params[index]
  if (!isObject(param)) throw new Error('Parameter not found')
  if (typeof param.$ref === 'string') {
    throw new Error(
      'This parameter is a $ref; edit it in the source editor or delete the reference',
    )
  }

  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new Error('Parameter name cannot be empty')
    param.name = name
  }
  if (patch.in !== undefined) param.in = patch.in
  if (patch.required !== undefined) {
    if (patch.required) param.required = true
    else delete param.required
  }
  if (patch.ref !== undefined || patch.type !== undefined) {
    const schema = isObject(param.schema) ? param.schema : {}
    if (patch.ref !== undefined) {
      if (patch.ref) {
        schema.$ref = schemaRef(patch.ref)
        delete schema.type
      } else {
        delete schema.$ref
      }
    }
    if (patch.type !== undefined) {
      const type = patch.type.trim()
      if (type) {
        delete schema.$ref
        schema.type = type
      } else {
        delete schema.type
      }
    }
    param.schema = schema
  }
}

export function deleteParameter(
  doc: JsonObject,
  pathUrl: string,
  method: string,
  index: number,
): void {
  const params = getOperationParameters(getOperation(doc, pathUrl, method), false)
  params.splice(index, 1)
}
