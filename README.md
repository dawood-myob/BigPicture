# BigPicture

AI-powered web app that turns hand-drawn sketches, whiteboard photos and existing diagrams into professional, editable diagrams plus generated documentation. See [Idea.md](Idea.md) for the product vision.

> Status: **Phase 1 (diagram model, editor, auth)**. Later phases are listed in the project brief.

## Repository layout

| Path                     | Purpose                                                            |
| ------------------------ | ------------------------------------------------------------------ |
| `apps/web`               | React + TypeScript + Vite + Tailwind frontend                      |
| `apps/api`               | Fastify + TypeScript backend (auth, companies, users, diagrams)    |
| `packages/diagram-model` | Canonical diagram model: Zod schema and pure operations            |
| `packages/llm`           | `LLMProvider` interface and adapters (Phase 2)                     |
| `packages/exporters`     | PNG / SVG / PDF / Mermaid / PlantUML / draw.io exporters (Phase 5) |

Shared packages export TypeScript source directly; Vite and tsup bundle them, so no separate build step is needed during development.

## Prerequisites

- Node.js 22+
- [pnpm](https://pnpm.io) 12 (`npm install -g pnpm`)
- Docker (for local PostgreSQL, Redis and S3-compatible storage)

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

## Scripts

| Command             | Description                           |
| ------------------- | ------------------------------------- |
| `pnpm lint`         | ESLint                                |
| `pnpm format:check` | Prettier check (`pnpm format` to fix) |
| `pnpm typecheck`    | TypeScript strict type check          |
| `pnpm test`         | Vitest in every workspace             |
| `pnpm build`        | Build all apps and packages           |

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
