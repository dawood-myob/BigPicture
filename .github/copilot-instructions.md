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

- Use a monorepo (pnpm workspaces): `apps/web`, `apps/api`, `packages/diagram-model`, `packages/llm`, `packages/exporters`.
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

## Open decisions (ask the user, do not assume)

- Product licence for BigPicture itself
- Hosting target (self-hosted only vs. SaaS)
- First LLM provider to implement fully
- Auth approach for MVP

## Per-phase checklist

Before finishing any phase, confirm:

- [ ] Builds, lints and typechecks cleanly
- [ ] New code has tests and they pass
- [ ] No new dependency without a licence check
- [ ] README and `.env.example` updated
- [ ] A short summary lists what was done, what was skipped and any open questions
