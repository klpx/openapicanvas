#!/usr/bin/env node
/**
 * OpenAPI Canvas server.
 *
 * Serves the built SPA and exposes a tiny API around a single OpenAPI file so
 * the spec mounted into the container can be edited from the browser and the
 * changes are written back to disk.
 *
 *   GET  /api/health      → { ok, specPath, exists }
 *   GET  /api/spec        → { path, format, content, mtimeMs }
 *   PUT  /api/spec        → body: { content, mtimeMs?, force? }
 *   GET  /api/spec/events → Server-Sent Events: "spec-changed" { mtimeMs }
 *   GET  /api/layout      → { path, exists, content? }
 *   PUT  /api/layout      → body: { layout }
 */
import { createServer } from 'node:http'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { watchFile, unwatchFile } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { load as yamlLoad } from 'js-yaml'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const PORT = Number(process.env.PORT ?? 8080)
const HOST = process.env.HOST ?? '0.0.0.0'
const SPEC_PATH = path.resolve(process.env.SPEC_PATH ?? '/spec/openapi.yaml')
const LAYOUT_PATH = path.resolve(
  process.env.LAYOUT_PATH ??
    path.join(
      path.dirname(SPEC_PATH),
      `${path.basename(SPEC_PATH, path.extname(SPEC_PATH))}.canvas.json`,
    ),
)
const DIST_DIR = path.resolve(process.env.DIST_DIR ?? path.join(__dirname, '..', 'dist'))
const MAX_BODY_BYTES = 20 * 1024 * 1024
const MIME_TOLERANCE_MS = 1

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
  '.yml': 'text/yaml; charset=utf-8',
}

/** @type {Set<import('node:http').ServerResponse>} */
const sseClients = new Set()

function log(...args) {
  console.log('[openapicanvas]', ...args)
}

function formatFromPath(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.json') return 'json'
  if (ext === '.yaml' || ext === '.yml') return 'yaml'
  return null
}

/**
 * Parse an OpenAPI text blob. The extension hint is tried first, then the
 * other syntax (JSON is valid YAML, so this only matters for error messages).
 * @param {string} text
 * @param {'json'|'yaml'|null} hint
 * @returns {Record<string, unknown>}
 */
function parseSpecText(text, hint) {
  const order = hint ? [hint, hint === 'json' ? 'yaml' : 'json'] : ['yaml', 'json']
  let lastError = new Error('Spec is empty')
  for (const fmt of order) {
    try {
      const doc = fmt === 'json' ? JSON.parse(text) : yamlLoad(text)
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        lastError = new Error('Spec root must be an object')
        continue
      }
      return /** @type {Record<string, unknown>} */ (doc)
    } catch (err) {
      lastError = err
    }
  }
  throw lastError
}

/** @param {Record<string, unknown>} doc */
function validateSpecDoc(doc) {
  const version = doc.openapi ?? doc.swagger
  if (typeof version !== 'string' || version.length === 0) {
    return 'Not an OpenAPI document: missing "openapi" or "swagger" field'
  }
  return null
}

async function readSpec() {
  const text = await readFile(SPEC_PATH, 'utf8')
  const info = await stat(SPEC_PATH)
  return {
    path: SPEC_PATH,
    format: formatFromPath(SPEC_PATH) ?? 'yaml',
    content: text,
    mtimeMs: info.mtimeMs,
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        const err = new Error('Request body too large')
        ;(/** @type {any} */ (err)).status = 413
        req.destroy()
        reject(err)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        const err = new Error('Request body must be valid JSON')
        ;(/** @type {any} */ (err)).status = 400
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function broadcastSpecChanged(payload) {
  const frame = `event: spec-changed\ndata: ${JSON.stringify(payload)}\n\n`
  for (const client of sseClients) {
    try {
      client.write(frame)
    } catch {
      sseClients.delete(client)
    }
  }
}

async function handleHealth(res) {
  let exists = true
  try {
    await stat(SPEC_PATH)
  } catch {
    exists = false
  }
  sendJson(res, 200, { ok: true, specPath: SPEC_PATH, layoutPath: LAYOUT_PATH, exists })
}

async function handleGetSpec(res) {
  try {
    sendJson(res, 200, await readSpec())
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') {
      sendJson(res, 404, {
        error: `Spec file not found at ${SPEC_PATH}. Mount a spec there or set SPEC_PATH.`,
      })
      return
    }
    throw err
  }
}

async function handleGetLayout(res) {
  try {
    const content = await readFile(LAYOUT_PATH, 'utf8')
    sendJson(res, 200, { path: LAYOUT_PATH, exists: true, content })
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code === 'ENOENT') {
      sendJson(res, 200, { path: LAYOUT_PATH, exists: false })
      return
    }
    throw err
  }
}

async function handlePutLayout(req, res) {
  const body = await readJsonBody(req)
  const layout = body?.layout
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) {
    sendJson(res, 400, { error: 'Body must contain a "layout" object' })
    return
  }

  const content = `${JSON.stringify(layout, null, 2)}\n`
  await writeFile(LAYOUT_PATH, content, 'utf8')
  log(`canvas layout written (${Buffer.byteLength(content)} bytes)`)
  sendJson(res, 200, { ok: true, path: LAYOUT_PATH })
}

async function handlePutSpec(req, res) {
  const body = await readJsonBody(req)
  const content = body?.content
  if (typeof content !== 'string' || content.length === 0) {
    sendJson(res, 400, { error: 'Body must contain a non-empty "content" string' })
    return
  }

  let doc
  try {
    doc = parseSpecText(content, formatFromPath(SPEC_PATH))
  } catch (err) {
    sendJson(res, 422, {
      error: `Invalid spec: ${err instanceof Error ? err.message : String(err)}`,
    })
    return
  }
  const invalid = validateSpecDoc(doc)
  if (invalid) {
    sendJson(res, 422, { error: invalid })
    return
  }

  let currentMtime = null
  try {
    currentMtime = (await stat(SPEC_PATH)).mtimeMs
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err
  }

  const clientMtime = typeof body.mtimeMs === 'number' ? body.mtimeMs : null
  if (
    !body.force &&
    currentMtime !== null &&
    clientMtime !== null &&
    Math.abs(currentMtime - clientMtime) > MIME_TOLERANCE_MS
  ) {
    sendJson(res, 409, {
      error: 'Spec file changed on disk since it was loaded',
      mtimeMs: currentMtime,
    })
    return
  }

  // Write in place: replacing the file with rename() does not work for
  // single-file bind mounts, and in-place writes are picked up by watchers.
  await writeFile(SPEC_PATH, content, 'utf8')
  const mtimeMs = (await stat(SPEC_PATH)).mtimeMs
  log(`spec written (${Buffer.byteLength(content)} bytes)`)
  broadcastSpecChanged({ mtimeMs })
  sendJson(res, 200, {
    ok: true,
    path: SPEC_PATH,
    format: formatFromPath(SPEC_PATH) ?? 'yaml',
    mtimeMs,
  })
}

function handleSpecEvents(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.write(': connected\n\n')
  sseClients.add(res)

  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000)

  const cleanup = () => {
    clearInterval(heartbeat)
    sseClients.delete(res)
  }

  req.on('close', cleanup)
  res.on('close', cleanup)
  res.on('error', cleanup)
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '')
  let filePath = path.resolve(DIST_DIR, rel)

  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
    sendJson(res, 403, { error: 'Forbidden' })
    return
  }

  try {
    const info = await stat(filePath)
    if (info.isDirectory()) filePath = path.join(filePath, 'index.html')
  } catch {
    // handled below
  }

  let body
  try {
    body = await readFile(filePath)
  } catch (err) {
    if (path.extname(filePath) !== '') {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    // SPA fallback for client-side routes.
    try {
      filePath = path.join(DIST_DIR, 'index.html')
      body = await readFile(filePath)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found. Run "pnpm build" first.')
      return
    }
  }

  const ext = path.extname(filePath).toLowerCase()
  const immutable = pathname.startsWith('/assets/')
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  })
  if (req.method === 'HEAD') {
    res.end()
  } else {
    res.end(body)
  }
}

const server = createServer(async (req, res) => {
  try {
    const method = req.method ?? 'GET'
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)

    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/health' && method === 'GET') {
        await handleHealth(res)
        return
      }
      if (url.pathname === '/api/spec' && method === 'GET') {
        await handleGetSpec(res)
        return
      }
      if (url.pathname === '/api/spec' && method === 'PUT') {
        await handlePutSpec(req, res)
        return
      }
      if (url.pathname === '/api/layout' && method === 'GET') {
        await handleGetLayout(res)
        return
      }
      if (url.pathname === '/api/layout' && method === 'PUT') {
        await handlePutLayout(req, res)
        return
      }
      if (url.pathname === '/api/spec/events' && method === 'GET') {
        handleSpecEvents(req, res)
        return
      }
      sendJson(res, 404, { error: 'Unknown API endpoint' })
      return
    }

    if (method !== 'GET' && method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' })
      res.end('Method not allowed')
      return
    }

    await serveStatic(req, res, url.pathname)
  } catch (err) {
    const status = /** @type {any} */ (err)?.status ?? 500
    if (status >= 500) log('request failed:', err)
    if (!res.headersSent) {
      sendJson(res, status, { error: err instanceof Error ? err.message : 'Internal error' })
    } else {
      res.end()
    }
  }
})

// Polling watcher: reliable on bind mounts and when editors replace the file
// via rename (inotify on the old inode would go silent).
watchFile(SPEC_PATH, { interval: 750 }, (curr, prev) => {
  if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) {
    broadcastSpecChanged({ mtimeMs: curr.mtimeMs })
  }
})

server.listen(PORT, HOST, () => {
  log(`listening on http://${HOST}:${PORT}`)
  log(`spec path: ${SPEC_PATH}`)
  log(`layout path: ${LAYOUT_PATH}`)
  log(`static dir: ${DIST_DIR}`)
})

function shutdown() {
  log('shutting down')
  for (const client of sseClients) client.end()
  sseClients.clear()
  unwatchFile(SPEC_PATH)
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 3000).unref()
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
