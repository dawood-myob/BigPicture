# BigPicture

AI-powered web app that turns hand-drawn sketches, whiteboard photos and existing diagrams into professional, editable diagrams plus generated documentation. See [Idea.md](Idea.md) for the product vision.

> Status: **Phase 8 (requirements, tests, code drafts and knowledge map)** on top of Phases 1-7. All phases of the project brief are built.

## Repository layout

| Path                     | Purpose                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| `apps/web`               | React + TypeScript + Vite + Tailwind frontend                      |
| `apps/api`               | Fastify + TypeScript backend (auth, companies, users, diagrams)    |
| `packages/diagram-model` | Canonical diagram model: Zod schema and pure operations            |
| `packages/llm`           | `LLMProvider` interface, adapters, structured output, pricing      |
| `packages/exporters`     | PNG / SVG / PDF / Mermaid / PlantUML / draw.io exporters (Phase 5) |
| `packages/collab`        | Maps a diagram to and from a Yjs document (live editing, Phase 6)  |

Shared packages export TypeScript source directly; Vite and tsup bundle them, so no separate build step is needed during development.

## Prerequisites

- Node.js 22+
- [pnpm](https://pnpm.io) 12 (`npm install -g pnpm`)
- Docker (optional: only for local PostgreSQL, Redis and S3-compatible storage, or to run the whole stack with `docker compose up`; the app also runs without it using embedded PGlite)

## Getting started

```sh
cp .env.example .env
pnpm install
docker compose up -d --wait   # PostgreSQL, Redis, S3-compatible storage
pnpm dev                      # API on :3000, web on :5173
```

Check the API: `curl http://localhost:3000/api/health`.

### Quick start without Docker

Without `DATABASE_URL` the API uses an embedded PGlite database stored in `DATA_DIR`, so you can try the app with no infrastructure:

```sh
pnpm install
ADMIN_PASSWORD='Platform-Secret-123' SEED_DEMO=true pnpm dev
```

### Signing in

- **Platform admin:** company field empty, username `ADMIN_USERNAME` (default `admin`), password `ADMIN_PASSWORD`. You must change the password on first login. Create companies here.
- **Demo data** (`SEED_DEMO=true`): company `acme` with users `acme-admin`, `acme-editor` and `acme-viewer`, all with password `Demo-Pass-1234`, and one sample flowchart. Never enable this in production.

### What Phase 1 provides

- Canonical diagram model (nodes, edges, groups, labels, confidence, ambiguities) validated with Zod.
- React Flow editor: pan/zoom, add/edit/delete nodes and edges, grouping, undo/redo, keyboard shortcuts and debounced autosave with optimistic-concurrency conflict handling. Viewers get a read-only editor.
- Companies with admin/editor/viewer roles, linked accounts across companies, server-side sessions (HttpOnly SameSite=Strict cookie), CSRF header, login lockout, audit log.
- Persistence in PostgreSQL (`DATABASE_URL`) using a small SQL migration runner. This deviates from the brief's Prisma/Drizzle suggestion to keep the dependency footprint small and to allow the embedded PGlite fallback.

### What Phase 2 provides

- `@bigpicture/llm`: one `LLMProvider` interface with adapters for **OpenAI (GPT)**, **Anthropic (Claude)**, **Azure OpenAI (shown as "Microsoft Copilot")** and **Ollama**. Gemini and Mistral are stubs that report "not implemented". All adapters support images (for sketch recognition) and take an injectable `fetch`, so tests never touch the network.
- `generateStructured`: asks for JSON, validates it against a Zod schema, and on invalid output feeds the errors back to the model and retries (3 attempts by default), summing token usage.
- Per-company provider settings under **AI** in the app (admins only). Bring your own key: keys are encrypted with AES-256-GCM (`BP_SECRET_KEY`, bound to company and provider), only a last-4 hint is ever returned, and keys are never logged or audited.
- Connection test (saved settings or unsaved edits), default-provider switching, per-company rate limit (`AI_RATE_LIMIT_PER_MIN`), and a usage page with token counts and estimated cost. Prices are public list prices and only estimates; unknown models are not costed.
- Custom endpoints are validated to limit SSRF: https only, no credentials, no private/loopback hosts unless an operator sets `AI_ALLOW_PRIVATE_ENDPOINTS=true` (needed for a local Ollama). DNS rebinding is not covered.
- AI features in later phases obtain a provider with `getProvider(ctx, user, purpose)`, which tracks usage and rate limits automatically.

### What Phase 3 provides

- **Sketch upload** (`/sketches`): PNG, JPEG or WebP up to `MAX_UPLOAD_MB` (default 10). The file type is verified from the file's magic bytes, not just the header. Images are stored in S3-compatible storage (`S3_ENDPOINT`), or on disk under `DATA_DIR/uploads` when no S3 is configured.
- **Job pipeline:** each upload becomes a job. With `REDIS_URL` set it runs on BullMQ/Redis (survives restarts, scales across nodes); without it an in-process queue is used, which is single-node only.
- **Recognition:** the job sends the image to the company's default vision-capable provider and asks for the canonical model as JSON, validated against a schema with retry. The prompt treats text inside the image as data, not instructions.
- **Ambiguity review** (`/sketches/:id`): the original, a read-only preview of the proposed diagram and a list of everything the AI was unsure about. For each item the user confirms, corrects the label or removes it. The diagram can only be created once every item is answered, and it is stored as an AI-created version.
- Tests use recorded-style model responses in `apps/api/test/fixtures`. **These were written by hand to match the sample sketches; they are not live captures from a real model.** Sample sketches are in `samples/sketches` (regenerate with `samples/generate-sketches.ps1`).

### What Phase 4 provides

Open a diagram and choose **Docs & assistant**.

- **Documentation** (editors and admins): generates executive summary, functional description, assumptions, risks and recommendations as Markdown, stored per diagram (latest 10) and downloadable as `.md`. Documents are marked out of date once the diagram changes.
- **Not presenting guesses as facts:** the model is told to describe only what is drawn, and to put anything it infers into assumptions, risks or recommendations marked _Inferred, not confirmed_. Each document opens with an AI-generated-draft banner naming the diagram version, provider, model and date, ends with a Sources section, and includes **checks computed from the diagram without AI** (unconnected nodes, dead ends, unlabelled decision branches, duplicate labels, low-confidence or unconfirmed items). References to elements that do not exist are dropped, and a warning is added if a large diagram had to be truncated.
- **Design assistant** (everyone who can read the diagram): explain, find gaps, simplify, suggest improvements, or free questions. Conversations are private per user and diagram, answers say which model wrote them and whether the diagram has changed since, and the assistant cannot modify the diagram.
- Diagram content is passed to the model as delimited data with instructions to ignore any instructions inside it; labels cannot close the data block. Generated Markdown is escaped and rendered without raw HTML.

### What Phase 5 provides

**Export** (editor toolbar, or `GET /api/diagrams/:id/export?format=…`): SVG, PNG, PDF, Mermaid, PlantUML, draw.io and a Markdown summary.

- SVG, PNG, Mermaid, PlantUML, draw.io and Markdown are produced in the browser from the diagram as it is on screen (including unsaved edits). **PNG is rasterised in the browser** from the SVG, so the server needs no native image libraries (this avoids `sharp`/libvips). **PDF is produced by the server** (`pdfkit`, MIT) from the saved version. The API cannot return PNG.
- Downloads are sent with `nosniff`, a sandboxing CSP and a sanitised file name, and exports are recorded in the audit log.
- Labels are always escaped, so a node label cannot inject markup into an SVG, draw.io file or Markdown.

**Import** (Diagrams page, or `POST /api/diagrams/import`): Mermaid flowcharts, PlantUML component-style diagrams and **uncompressed** draw.io files (draw.io: File > Properties > untick _Compressed_). Imports create a new diagram with an `import` version and report anything that was skipped. Limits: 2 MB, flowchart-only Mermaid (no sequence or class diagrams), no PlantUML sequence/class syntax, no compressed draw.io, no XML entity expansion.

**Round trips** (covered by tests): labels, connections, directions and groups survive Mermaid, PlantUML and draw.io. draw.io also keeps positions, sizes, nesting and node types. Mermaid and PlantUML do not carry coordinates, so imports are auto-laid-out.

**Convert** (editor toolbar, `POST /api/diagrams/:id/transform`): flowchart-to-BPMN, architecture-to-C4 or to a plain flowchart, done by the configured AI provider. The result is **only a proposal**: it is shown next to the original and nothing is saved until you choose _Create diagram_, which creates a new diagram marked as an AI draft, with an open question saying so plus the model's own doubts. The original is never changed.

### What Phase 6 provides

- **Search and organise** (Diagrams page): full-text search (PostgreSQL FTS over titles, element labels and tags, with highlighted snippets), filters by status, category and tag, tags (up to 20 per diagram) and per-company categories (admins manage them). Search input is reduced to letters and digits, so it cannot inject query operators.
- **Version history** (editor > _History_, or `GET /api/diagrams/:id/versions`): every save is a version. Compare any version with the current one (added, removed and changed elements), save a named version, and restore. Restoring first keeps the current state as a version, so nothing is lost. An approved diagram records which version was approved.
- **Audit trail:** per diagram (_History_ page) and company-wide for admins (**Audit** in the menu, `GET /api/audit`), filterable by action and person. Status changes, restores, tags, comments, exports and AI use are recorded.
- **Review workflow:** Draft, In review, Approved. Editors send a diagram for review; only admins approve, request changes or reopen. Every decision records who, when, which version and an optional note. Editing an approved diagram sends it back to Draft. There is **no four-eyes rule**: an admin may approve their own submission.
- **Comments** (editor side panel): on the whole diagram or on one element, resolve or reopen, and delete (own comments, or any by an admin). Viewers can read but not write comments.
- **Live collaboration:** people who open the same diagram edit it together over a WebSocket (`/api/diagrams/:id/live`, the Yjs sync protocol, `y-websocket` MIT). Others appear as coloured initials. While a diagram is live the **server is the only writer**, so REST autosave is paused and a `PUT` returns 409 `live_session`; edits are saved a moment after they are made and when the last person leaves. The server checks the session cookie, origin and role (viewers cannot write), validates every change against the diagram schema and reverts anything invalid. Undo/redo only reverts your own changes. If the connection drops the editor becomes read-only and reconnects with back-off; if live editing is unavailable it falls back to normal autosave.
  - Limitations: the live server is in-memory and **single-node** (run one API instance), and presence is not authenticated per client. A reverse proxy must pass WebSocket upgrades (see [DEPLOYMENT.md](DEPLOYMENT.md)).

### What Phase 7 provides

- **Share links** (editor > _Share_, admins only): public or password-protected, with an optional expiry, revocable at any time. The viewer at `/s/<token>` is read-only and shows an SVG rendering. **Embedding:** `/embed/<token>` can be placed in an `<iframe>`; the site sends `frame-ancestors 'none'` everywhere else. Restrict who may embed with `EMBED_ALLOWED_ORIGINS` (default `*`, or a comma-separated list of origins).
- **API tokens** (**API tokens** in the menu, admins only): bearer tokens with scopes `diagrams.read`, `diagrams.write` and `comments.write`, shown once, stored hashed, revocable, at most `API_TOKEN_MAX_PER_COMPANY` (default 50) active per company. Tokens are default-deny: only routes that explicitly allow a token scope accept one. Send `Authorization: Bearer <token>`.
- **Documented REST API:** the OpenAPI document is at `/api/openapi.json` and a browsable page at `/api/docs`.
- **Integrations** (**Integrations** in the menu, admins only): outbound webhooks for `diagram.created`, `diagram.status_changed` and `diagram.approved`, signed with HMAC-SHA256, with a delivery log and a test button. The integration interface is in `apps/api/src/modules/integrations`, so GitHub, Confluence, Jira or Cortexa can be added as further kinds. Cortexa itself is still on hold. Webhook URLs follow the same SSRF rules as AI endpoints (DNS rebinding is only partly mitigated).
- Limitations: editing an approved diagram returns it to draft without firing a webhook, and a token with `diagrams.write` can trigger AI routes charged to the company's key.

### What Phase 8 provides

Everything here is a **draft for a person to review**. Each result opens with a banner saying so, names the diagram version and AI model it came from, marks anything the model guessed as _Inferred, not confirmed_, and lists the diagram elements it covers. Elements the model invents (ids that are not in the diagram) are dropped and counted.

- **Requirements and test cases** (editor > _Requirements, tests & code_): epics, user stories and acceptance criteria, or test cases with steps and expected results. Available at any diagram status.
- **Code drafts**: Terraform, Kubernetes manifests and an OpenAPI description. These are only generated for an **approved** diagram (otherwise the API answers 409 before any AI call is made). Files are limited to safe relative paths and the right extensions, and are shown as text and offered as downloads (one `.md` for the whole draft, or each file raw). Generated code is never executed, planned or applied. Automated checks flag likely hard-coded secrets, unbalanced HCL, Kubernetes problems (missing fields, `Secret` objects, privileged containers, host networking, unpinned images) and OpenAPI problems. They are structural checks only, so run `terraform validate` / `kubeconform` / an OpenAPI linter before trusting a draft.
- Drafts are listed per diagram, marked out of date when the diagram changed, and the latest 10 per kind are kept. Generating and downloading are written to the audit log. The routes are under `/api/diagrams/:id/artefacts` and are in the OpenAPI document (token scopes `diagrams.read` / `diagrams.write`).
- **Knowledge map** (**Knowledge map** in the menu, `GET /api/knowledge/graph`): shows elements that appear in two or more diagrams of your company and which diagrams they link. It is computed without AI by matching identical labels (ignoring case and punctuation), so it gives hints to check, not facts. Generic labels such as Start and End are ignored.

### User interface

The app is responsive: a sidebar on large screens and a menu drawer on phones, with the editor side panel becoming a bottom sheet. Usernames may be email addresses (for example `dawood.ali@myob.com`), compared case-insensitively. AI settings fetch the available models from the provider once a key is entered and offer them in a drop-down (**Refresh** reloads; _Other_ lets you type an id). Azure OpenAI cannot list deployments, so type the deployment name there.

### End-to-end browser tests

Playwright drives a real browser against the built app and a fake OpenAI-compatible server, on a desktop and a phone-sized screen: email sign-in, menu and overflow checks, editor layout, and sketch to diagram to Mermaid export.

```sh
pnpm build
pnpm exec playwright install chromium   # once, or use an installed browser:
E2E_BROWSER_CHANNEL=msedge pnpm e2e
```

### End-to-end smoke test

`scripts/smoke.mjs` drives a running instance (for example `docker compose up -d --wait app`) with a fake OpenAI-compatible server: sign-in, company, AI settings, upload, review, confirm, export (PDF and SVG), import, conversion, then tags, named versions, search, review workflow, comments, audit and the live WebSocket. Start the app with `AI_ALLOW_PRIVATE_ENDPOINTS=true`, then:

```sh
BASE_URL=http://localhost:3000 node scripts/smoke.mjs
```

## Deployment (bigpicture.appitome.au)

**Step-by-step instructions are in [DEPLOYMENT.md](DEPLOYMENT.md)** (production compose file, HTTPS proxy, first use, backups, upgrades, troubleshooting).

`docker build -t bigpicture .` produces one image that serves the API and the web app on port 3000 (non-root user, `/api/health` health check). The pipeline must provide:

| Variable                                                     | Notes                                                                         |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `NODE_ENV=production`                                        | Production mode requires the three variables below                            |
| `DATABASE_URL`                                               | PostgreSQL connection string                                                  |
| `ADMIN_PASSWORD`                                             | Initial platform admin password (changed at first login; must be strong)      |
| `BP_SECRET_KEY`                                              | 32+ random characters; encrypts stored AI keys. Losing it makes keys unusable |
| `PUBLIC_URL=https://bigpicture.appitome.au`                  |                                                                               |
| `COOKIE_SECURE=true`, `TRUST_PROXY=true`                     | When behind the HTTPS reverse proxy                                           |
| `REDIS_URL`                                                  | Recommended; required to run more than one instance                           |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` | Recommended; otherwise uploads use the `/data` volume                         |
| `MAX_UPLOAD_MB`                                              | Optional                                                                      |

## Scripts

| Command             | Description                           |
| ------------------- | ------------------------------------- |
| `pnpm lint`         | ESLint                                |
| `pnpm format:check` | Prettier check (`pnpm format` to fix) |
| `pnpm typecheck`    | TypeScript strict type check          |
| `pnpm test`         | Vitest in every workspace             |
| `pnpm build`        | Build all apps and packages           |
| `pnpm e2e`          | Browser tests (build first)           |

CI (`.github/workflows/ci.yml`) runs lint, format check, typecheck, test and build.

## Local infrastructure

`docker-compose.yml` provides PostgreSQL 17 (`:5432`), Redis 7 (`:6379`) and an S3-compatible store (`:8333`). Credentials are local-development defaults only.

The S3-compatible store is **SeaweedFS** (Apache-2.0). MinIO, named in the original brief, is AGPL-licensed and its community Docker images are no longer published, so it was not used. Application code talks plain S3, so the store can be swapped.

## Product decisions

- **URL:** `https://bigpicture.appitome.au` (deployment pipeline is managed separately).
- **Sign-in:** username and password per company, in the same model as Cortexa: a platform super-admin creates companies, company admins manage their users (admin, editor, viewer), and one person's accounts in several companies can be linked for one-click switching. OAuth/OIDC may be added later.
- **AI providers:** Claude, GPT and Microsoft Copilot (Azure OpenAI), all implemented fully and configured per company. Bring your own key: customers store their own access keys (encrypted at rest); BigPicture supplies none.
- **Integrations:** Cortexa (`https://cortexa.appitome.au`) is the planned first integration and is **on hold** until confirmed.

The full list and rationale are in [.github/copilot-instructions.md](.github/copilot-instructions.md).

## Licence

BigPicture is currently for **personal use** by its owner. No open-source licence is granted yet; the licence will be decided later.
