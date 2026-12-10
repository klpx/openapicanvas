# OpenAPI Canvas

An interactive canvas for OpenAPI specifications: schemas and operations are
laid out as a graph, and `$ref`s become edges you can follow. The app can load
a spec from a URL, from your computer, or — when run with Docker — from a file
mounted into the container that you can edit in the browser.

## Features

- Graph view of `components.schemas` and every operation in `paths`
- Dereferences `$ref`s to `components.responses`, `components.requestBodies`
  and `components.parameters`, so shared error responses and bodies show up
  with their description and schema
- Follow `$ref`s by clicking them; hide/show schemas and paths
- Search, fit-to-view, mini-map
- URL state (`?url=`, `?hide=`, `?show=`) so views are shareable
- **Visual editing on the canvas** (server mode): rename schemas (all `$ref`s
  are rewritten), edit descriptions and properties, change a property to a
  `$ref` or primitive type, add/remove properties and schemas, and edit
  operations: method/path, summary, parameters, request body, responses and tags
- **Source editor** (server mode): edit the raw JSON/YAML in a text panel; both
  modes share the same document
- Validate and save straight to the mounted file
- **Canvas layout sidecar**: node positions and the viewport are saved next to
  the spec (`openapi.canvas.json`) and restored automatically; the OpenAPI file
  itself stays clean
- **Live reload**: changes made to the file by an external editor (or another
  browser tab) appear in the canvas automatically
- Optimistic conflict detection so you never silently overwrite external edits

## Quick start with Docker

The image is published to GitHub Container Registry. Put your spec in a
directory and mount that directory at `/spec`:

```bash
docker run --rm -p 8080:8080 \
  -v "$PWD/spec:/spec" \
  ghcr.io/klpx/openapicanvas:latest
```

Open <http://localhost:8080>. The spec is loaded automatically. Use
**Canvas** (<kbd>Ctrl/⌘</kbd>+<kbd>Shift</kbd>+<kbd>E</kbd>) to edit fields
directly on the graph, or **Source** (<kbd>Ctrl/⌘</kbd>+<kbd>E</kbd>) for the
raw JSON/YAML. Saving (<kbd>Ctrl/⌘</kbd>+<kbd>S</kbd> or the bar above the
canvas) writes the file back to the host.

`SPEC_PATH` is the path *inside* the container and defaults to
`/spec/openapi.yaml`; its extension selects the preferred parser:

```bash
# YAML (default): expects ./spec/openapi.yaml
docker run --rm -p 8080:8080 -v "$PWD/spec:/spec" ghcr.io/klpx/openapicanvas:latest

# JSON: expects ./spec/openapi.json
docker run --rm -p 8080:8080 \
  -v "$PWD/spec:/spec" \
  -e SPEC_PATH=/spec/openapi.json \
  ghcr.io/klpx/openapicanvas:latest
```

The directory must already contain the file; the name is free (`SPEC_PATH`
points at it). Mounting a directory rather than a single file is recommended:
editors that save atomically replace the file, and a single-file bind mount
does not survive that replacement. If you do mount a single file, in-app
saving still works (writes are in place), but an external save-by-rename can
leave the container seeing a missing file until it is restarted.

### Docker Compose

`docker-compose.yml` is included and, by default, edits the bundled
`public/petstore.json` demo spec:

```bash
docker compose up --build
# or point it at your own spec directory
SPEC_DIR="$PWD/spec" SPEC_PATH=/spec/openapi.yaml docker compose up
```

### File permissions (Linux)

The image runs as the unprivileged `node` user (uid 1000). If saving fails
because the mounted directory is owned by another uid, run the container with
your own uid/gid:

```bash
docker run --rm -p 8080:8080 --user "$(id -u):$(id -g)" \
  -v "$PWD/spec:/spec" \
  ghcr.io/klpx/openapicanvas:latest
```

On Docker Desktop (macOS/Windows) the default user can normally write to bind
mounts without extra flags.

## Editing behaviour

- Only the **mounted** spec is editable. Specs loaded from a URL or uploaded
  from disk stay read-only.
- **Canvas mode** turns every node into a small form:
  - schemas: rename, description, type badge; per property — required, name,
    type or `$ref` target, description, format, enum; add/delete property;
    add/delete schema;
  - operations: method and path (the operation is moved in `paths`), summary,
    operation-level parameters, request body `$ref`, responses (status,
    schema, description), tags; add/delete parameters, responses and operations.
- Renaming a schema rewrites every `$ref` that points at it. Deleting a schema
  that is still referenced is blocked (fix or remove the references first).
- Parameters declared on the path item (rather than the operation) are shown
  read-only in canvas mode; edit them in the source editor.
- Both editors share one in-memory document: canvas edits update the source
  text, and valid source edits update the canvas after a short debounce.
- Save is disabled while the document does not parse or lacks
  `openapi`/`swagger`; the parser error appears in the editor or above the canvas.
- The server validates the document again before writing.
- Writes happen **in place** (not via rename), which is what makes single-file
  bind mounts persist the change on the host.
- Every save records the file `mtime`. If the file changed on disk in the
  meantime, the save is rejected with a conflict banner offering *Reload from
  disk* or *Overwrite with mine*.
- The app listens to a Server-Sent Events stream. External changes reload
  silently when there are no local edits; otherwise you get the same banner.
- **Format** pretty-prints the document (JSON with 2-space indent, YAML via
  js-yaml) without saving automatically.

## Canvas layout sidecar

In server mode the canvas persists node positions and the last viewport in a
separate JSON file next to the spec:

```json
{
  "version": 1,
  "positions": {
    "schema:Pet": { "x": 120, "y": 80 },
    "operation:GET /pet": { "x": 520, "y": 40 }
  },
  "viewport": { "x": -50, "y": -30, "zoom": 0.8 }
}
```

- Default location: same directory, same basename + `.canvas.json`
  (`/spec/openapi.yaml` → `/spec/openapi.canvas.json`). Override with
  `LAYOUT_PATH`.
- Keys are `schema:<name>` and `operation:<METHOD> <path>`, so they do not
  depend on `operationId`.
- The file is created on the first drag/pan/zoom and saved automatically; the
  mounted spec stays untouched. Invalid or missing files fall back to dagre.
- Nodes without a saved position are still placed by dagre, so new
  schemas/operations appear automatically.
- **Auto layout** (button above the canvas when a layout exists) clears saved
  positions and the viewport.
- Renaming a schema or moving an operation resets that node's saved position
  (drag it once to pin it again).
- The mounted directory must be writable for the sidecar; mount the directory
  rather than a single spec file. In static mode (GitHub Pages) there is no
  sidecar and the layout is recomputed on every load.

## Environment variables

| Variable   | Default             | Description                                      |
| ---------- | ------------------- | ------------------------------------------------ |
| `SPEC_PATH`| `/spec/openapi.yaml`| Path to the spec file inside the container       |
| `LAYOUT_PATH` | next to `SPEC_PATH` | Canvas layout sidecar (default `<spec>.canvas.json`) |
| `PORT`     | `8080`              | HTTP port                                        |
| `HOST`     | `0.0.0.0`           | Bind address                                     |
| `DIST_DIR` | `/app/dist`         | Directory with the built SPA                     |
| `API_PROXY`| `http://localhost:8080` | Dev only: where Vite proxies `/api`          |

## HTTP API

| Method & path       | Description |
| ------------------- | ----------- |
| `GET /api/health`   | `{ ok, specPath, exists }` |
| `GET /api/spec`     | `{ path, format, content, mtimeMs }` |
| `PUT /api/spec`     | Body `{ content, mtimeMs?, force? }`; validates and writes |
| `GET /api/spec/events` | SSE stream; `spec-changed` events carry `{ mtimeMs }` |
| `GET /api/layout`   | `{ path, exists, content? }` — canvas layout sidecar |
| `PUT /api/layout`   | Body `{ layout }`; writes the sidecar as pretty JSON |

There is no authentication. Run the container on a trusted network or behind
a reverse proxy that adds auth; do not expose the write endpoint publicly.

## Local development

Requirements: Node.js 20.19+ (or 22.12+) and pnpm 10.

```bash
pnpm install

# Terminal 1 — API + file watching (no UI; Vite serves it)
SPEC_PATH=./public/petstore.json PORT=8080 node server/index.mjs

# Terminal 2 — SPA with hot reload, /api proxied to :8080
pnpm dev
```

Production-like run without Docker:

```bash
pnpm build
SPEC_PATH=./public/petstore.json pnpm start
# → http://localhost:8080
```

## Building and publishing the image

Build locally:

```bash
docker build -t openapicanvas .
```

The GitHub Actions workflow in
[`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml)
builds and pushes `ghcr.io/klpx/openapicanvas`:

- push to `main` → `latest`, `main`, and `sha-<short>` tags
- tag `v1.2.3` → `1.2.3`, `1.2`, `sha-<short>` tags
- pull requests → build only (no push)

It uses the built-in `GITHUB_TOKEN` with `packages: write`, so no extra secret
is required. If the package is private, pull it with a PAT that has
`read:packages`:

```bash
echo "$GHCR_TOKEN" | docker login ghcr.io -u <username> --password-stdin
```

## GitHub Pages (read-only demo)

The static SPA is deployed to GitHub Pages by
[`.github/workflows/pages.yml`](.github/workflows/pages.yml) on every push to
`main`:

**https://klpx.github.io/openapicanvas/**

One-time setup: in the repository go to **Settings → Pages → Build and
deployment → Source** and choose **GitHub Actions**.

The production build uses relative asset URLs, so it also works under a custom
domain or any sub-path. There is no editing server in this mode: you can load a
spec from a URL or from disk and browse the graph, but canvas/Source editing and
saving to disk require the Docker image above. `?url=…` links work when the
remote spec allows CORS (or is same-origin).

## Project layout

```
server/index.mjs          tiny HTTP server: static assets, spec read/write, SSE
src/lib/openapi-parser.ts OpenAPI → schemas/paths graph model
src/lib/spec-text.ts      JSON/YAML parsing, validation, formatting
src/lib/layout-engine.ts  dagre layout for React Flow
src/components/           canvas nodes, sidebar, spec editor
Dockerfile                multi-stage build (Vite → dist, minimal runtime)
docker-compose.yml        example mount for local use
```
