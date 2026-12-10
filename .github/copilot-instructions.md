# BigPicture: Project Brief

## Role

You are a senior full-stack engineer building **BigPicture**, an AI-powered web app that turns hand-drawn sketches, whiteboard photos and existing diagrams into professional, editable diagrams plus generated documentation. Follow the product vision in `Idea.md`.

## Ground rules

- Use **only open-source, actively maintained dependencies** with permissive licences (MIT, Apache-2.0, BSD). Flag any dependency with a copyleft or unclear licence before adding it.
- Never invent APIs, package names or versions. If unsure, check the official docs or ask.
- Work in small, reviewable commits. Every phase must leave the app **building, tested and runnable**.
- Prefer boring, well-known solutions over clever ones. Explain trade-offs briefly in the PR description.
- Ask before making decisions listed under "Open decisions" below.

## Suggested stack (open-source defaults, adjustable)

| Concern                | Choice                                                                                           |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| Frontend               | React + TypeScript, Vite                                                                         |
| UI                     | Tailwind CSS + shadcn/ui                                                                         |
| Diagram canvas         | React Flow (node-based editing)                                                                  |
| Backend                | Node.js + TypeScript (Fastify or NestJS)                                                         |
| Database               | PostgreSQL with Prisma or Drizzle ORM                                                            |
| Cache / queue          | Redis + BullMQ                                                                                   |
| File storage           | S3-compatible (MinIO for local dev)                                                              |
| Auth                   | OIDC (Keycloak or Authentik) or Auth.js                                                          |
| Realtime collaboration | Yjs                                                                                              |
| LLM abstraction        | Provider interface with adapters for OpenAI, Azure OpenAI, Anthropic, Gemini, Mistral and Ollama |
| Diagram formats        | Mermaid, PlantUML, draw.io XML, SVG                                                              |
| Testing                | Vitest, Playwright                                                                               |
| DevOps                 | Docker Compose, GitHub Actions                                                                   |

## Architecture principles

- Use a monorepo (pnpm workspaces): `apps/web`, `apps/api`, `packages/diagram-model`, `packages/llm`, `packages/exporters`, `packages/collab`.
- Define a **canonical diagram model** (typed JSON schema: nodes, edges, groups, labels, confidence scores, ambiguities). Every importer, exporter and AI feature reads and writes this model.
- AI calls go through a single `LLMProvider` interface. Providers must be swappable per workspace, with API keys encrypted at rest.
- Sketch recognition uses a **vision-capable LLM** that returns the canonical model as validated JSON (schema-checked, with retry on invalid output). Low-confidence elements become **ambiguities** for user confirmation.
- Every diagram change is versioned and written to an audit log.

## Quality bar

- TypeScript strict mode, ESLint, Prettier, no `any` without justification.
- Unit tests for the diagram model, exporters and LLM adapters. Playwright tests for the core upload-to-export flow.
- Validate all input with a schema library (e.g. Zod). Follow OWASP basics: authz checks on every endpoint, upload type and size limits, no secrets in code or logs.
- Accessibility: keyboard navigation and sensible ARIA labels for the editor.
- Provide `README.md`, `.env.example`, and a one-command local start via `docker compose up`.

## Decisions made

- **Public URL:** `https://bigpicture.appitome.au`. The deployment pipeline is set up separately by the owner. The app must be configurable for it (`PUBLIC_URL`, secure cookies, trusted reverse proxy, allowed origins) and run behind a TLS reverse proxy.
- **Auth and tenancy:** modelled on the owner's Cortexa project (`C:\Repo\MyMDEditor\MyMDEditor\web`, formerly MDHub). Reuse its design, not its code:
  - **Platform super-admin** (bootstrap admin from env, forced password change at first login) creates **companies**. A company is the tenant. The Phase 1 "workspace" concept maps to a company.
  - **Company admin** manages the company's users. Roles: `superadmin`, `admin`, `editor`, `viewer`, using a permission matrix.
  - Username and password sign-in, with the company slug entered at login. Company names are never listed publicly. scrypt hashing, server-side sessions in an HttpOnly SameSite cookie, CSRF header, login lockout.
  - **Linked accounts:** one person can have one account per company, and the accounts can be linked for one-click company switching. A switch creates a new session and revokes the old one. Resetting, disabling or deleting an account unlinks it. Super-admins cannot be linked.
  - Every query is scoped by the company ID from the session, never from the request, and this is covered by tenant-isolation tests.
  - **OAuth/OIDC sign-in is "maybe" later.** Keep the auth layer pluggable, but do not build it until asked.
- **AI providers:** implement **all three fully in Phase 2**, as in Cortexa: Claude (Anthropic), GPT (OpenAI) and Microsoft Copilot. Microsoft Copilot means Azure OpenAI / Azure AI Foundry (endpoint, key, deployment name, API version), because M365 Copilot has no API-key access. Gemini, Mistral and Ollama stay as stubs. Provider settings are per company and API keys are encrypted at rest.
  - **Bring your own key:** BigPicture ships with no provider keys. Customers enter and store their own access keys in the app (company admins, as in Cortexa's AI settings). Keys are encrypted at rest (AES-256-GCM, secret from env), never returned by the API (last 4 characters only) and scrubbed from logs and errors. AI is off until a key is saved. Assumption: keys are per company, not per individual user. Confirm if per-user keys are wanted.
- **First integration:** Cortexa (`https://cortexa.appitome.au`, REST API `/api/v1` with client-credentials token, plus an MCP server). **On hold:** do not build it until the owner confirms. Keep the integration interface generic so Cortexa can be added later.

- **Licence:** personal use for now (same as Cortexa). The owner will decide the product licence later. Do not add a LICENSE file.
- **Approval:** the owner approved building all phases (0-8). The Cortexa integration stays on hold: build the generic integration interface but not the Cortexa adapter.
- **Testing environment:** Docker Desktop is being removed from the owner's machine (company policy). Docker-based checks (compose, image build, `scripts/smoke.mjs` against real PostgreSQL/Redis/S3) were run while it was available. Otherwise test without Docker: embedded PGlite, in-memory/file object store, inline queue, Playwright.

- **UI:** responsive (phone first), shared primitives in `apps/web/src/ui.tsx`, branding in `brand.tsx`, page headers via `PageHeader`. Usernames may be email addresses. Model fields are drop-downs fed by `POST /api/ai/providers/:provider/models`. Browser tests run with `pnpm e2e`.

- **Generated artefacts (Phase 8):** requirements, tests, Terraform, Kubernetes and OpenAPI are drafts. Keep the review banner, the source line, the "Inferred, not confirmed" marks and the automated checks in `apps/api/src/modules/derive/artefacts.ts`. Code kinds need an approved diagram, are never executed, and file paths are validated. The knowledge map is deterministic label matching, not AI.
- **Model parameters:** newer models reject a custom `temperature`. Adapters use `withTemperatureFallback` (`packages/llm/src/temperature.ts`) to retry once without it. Live provider checks need a real key, so keep them out of CI and never print or commit keys.

## Open decisions (ask the user, do not assume)

- Cortexa integration go-ahead
- Whether AI keys should also be per individual user

## Per-phase checklist

Before finishing any phase, confirm:

- [ ] Builds, lints and typechecks cleanly
- [ ] New code has tests and they pass
- [ ] No new dependency without a licence check
- [ ] README and `.env.example` updated
- [ ] A short summary lists what was done, what was skipped and any open questions
