import type { FastifyInstance } from 'fastify';
import { z, type ZodType } from 'zod';
import { PERMISSION_KEY } from '../../lib/http.js';
import { createBody as createDiagramBody, patchBody, saveBody } from '../diagrams/routes.js';
import { importBody } from '../convert/routes.js';
import { generateBody as artefactBody } from '../derive/service.js';
import { transformBody } from '../convert/service.js';
import { listQuery, tagsBody, categoryBody } from '../repository/organise.js';
import { commentBody, resolveBody, statusBody } from '../repository/review.js';
import { labelBody } from '../repository/versions.js';
import { confirmBody } from '../sketches/routes.js';
import { TOKEN_SCOPES } from '../tokens/service.js';

export interface RouteInfo {
  method: string;
  url: string;
  /** `undefined` when the route has no guard (public); `null` when guarded without a permission. */
  permission: string | null | undefined;
}

interface Operation {
  summary: string;
  tag: string;
  body?: ZodType;
  query?: ZodType;
}

/** Documented operations, keyed by `METHOD /path`. The drift test keeps this in step with the real routes. */
export const OPERATIONS: Record<string, Operation> = {
  'GET /api/health': { summary: 'Liveness check', tag: 'System' },
  'GET /api/token-info': { summary: 'Describe the calling token (scopes, expiry)', tag: 'System' },
  'GET /api/ai/status': { summary: 'Whether an AI provider is configured', tag: 'System' },

  'GET /api/diagrams': { summary: 'List and search diagrams', tag: 'Diagrams', query: listQuery },
  'POST /api/diagrams': { summary: 'Create a diagram', tag: 'Diagrams', body: createDiagramBody },
  'GET /api/diagrams/:id': { summary: 'Get a diagram with its model', tag: 'Diagrams' },
  'PUT /api/diagrams/:id': {
    summary: 'Save a new model (optimistic concurrency via baseVersion)',
    tag: 'Diagrams',
    body: saveBody,
  },
  'PATCH /api/diagrams/:id': {
    summary: 'Rename or recategorise a diagram',
    tag: 'Diagrams',
    body: patchBody,
  },
  'DELETE /api/diagrams/:id': { summary: 'Delete a diagram', tag: 'Diagrams' },
  'GET /api/diagrams/:id/export': {
    summary: 'Export as mermaid, plantuml, drawio, svg or markdown (?format=)',
    tag: 'Diagrams',
  },
  'POST /api/diagrams/import': {
    summary: 'Import Mermaid or draw.io text as a new diagram',
    tag: 'Diagrams',
    body: importBody,
  },
  'POST /api/diagrams/:id/transform': {
    summary: 'AI-assisted conversion; returns a draft model for review (nothing is saved)',
    tag: 'Diagrams',
    body: transformBody,
  },

  'GET /api/tags': { summary: 'List tags with usage counts', tag: 'Organise' },
  'GET /api/diagrams/:id/tags': { summary: 'Tags of one diagram', tag: 'Organise' },
  'PUT /api/diagrams/:id/tags': {
    summary: 'Replace the tags of a diagram',
    tag: 'Organise',
    body: tagsBody,
  },
  'GET /api/categories': { summary: 'List categories', tag: 'Organise' },
  'POST /api/categories': { summary: 'Create a category', tag: 'Organise', body: categoryBody },

  'POST /api/diagrams/:id/status': {
    summary:
      'Move through draft, in_review and approved (approving needs an administrator session)',
    tag: 'Review',
    body: statusBody,
  },
  'GET /api/diagrams/:id/comments': { summary: 'List comments', tag: 'Review' },
  'POST /api/diagrams/:id/comments': {
    summary: 'Add a comment',
    tag: 'Review',
    body: commentBody,
  },
  'PATCH /api/diagrams/:id/comments/:commentId': {
    summary: 'Resolve or reopen a comment',
    tag: 'Review',
    body: resolveBody,
  },
  'DELETE /api/diagrams/:id/comments/:commentId': { summary: 'Delete a comment', tag: 'Review' },

  'GET /api/diagrams/:id/versions': { summary: 'Version history', tag: 'Versions' },
  'GET /api/diagrams/:id/versions/:version': { summary: 'One historic version', tag: 'Versions' },
  'GET /api/diagrams/:id/versions/:version/diff': {
    summary: 'Diff a version against another (?to=)',
    tag: 'Versions',
  },
  'POST /api/diagrams/:id/versions': {
    summary: 'Name the current version',
    tag: 'Versions',
    body: labelBody,
  },
  'POST /api/diagrams/:id/versions/:version/restore': {
    summary: 'Restore a version as a new version',
    tag: 'Versions',
  },
  'GET /api/diagrams/:id/audit': { summary: 'Audit trail of one diagram', tag: 'Versions' },

  'GET /api/diagrams/:id/docs': { summary: 'List generated documents', tag: 'AI' },
  'POST /api/diagrams/:id/docs': { summary: 'Generate documentation (draft)', tag: 'AI' },
  'GET /api/diagrams/:id/docs/:docId': { summary: 'Read a generated document', tag: 'AI' },
  'GET /api/diagrams/:id/docs/:docId/download': {
    summary: 'Download a document as Markdown',
    tag: 'AI',
  },
  'DELETE /api/diagrams/:id/docs/:docId': { summary: 'Delete a generated document', tag: 'AI' },
  'GET /api/diagrams/:id/chat': { summary: 'Design assistant conversation', tag: 'AI' },
  'POST /api/diagrams/:id/chat': { summary: 'Ask the design assistant', tag: 'AI' },
  'DELETE /api/diagrams/:id/chat': { summary: 'Clear the conversation', tag: 'AI' },

  'GET /api/diagrams/:id/artefacts': {
    summary: 'List generated requirements, tests and code drafts (?kind=)',
    tag: 'AI',
  },
  'POST /api/diagrams/:id/artefacts': {
    summary:
      'Derive a draft: requirements, tests, terraform, kubernetes or openapi (code needs an approved diagram)',
    tag: 'AI',
    body: artefactBody,
  },
  'GET /api/diagrams/:id/artefacts/:artefactId': { summary: 'Read a generated draft', tag: 'AI' },
  'GET /api/diagrams/:id/artefacts/:artefactId/download': {
    summary: 'Download a draft as Markdown, or one generated file with ?file=<index>',
    tag: 'AI',
  },
  'DELETE /api/diagrams/:id/artefacts/:artefactId': {
    summary: 'Delete a generated draft',
    tag: 'AI',
  },
  'GET /api/knowledge/graph': {
    summary: 'Elements shared between diagrams and the diagrams they connect',
    tag: 'Knowledge',
  },

  'POST /api/sketches': {
    summary: 'Upload a sketch image (raw body, image/png|jpeg|webp; ?title=)',
    tag: 'Sketches',
  },
  'GET /api/sketches': { summary: 'List sketch jobs', tag: 'Sketches' },
  'GET /api/sketches/:id': { summary: 'Sketch job status and extracted draft', tag: 'Sketches' },
  'GET /api/sketches/:id/image': { summary: 'The uploaded image', tag: 'Sketches' },
  'POST /api/sketches/:id/retry': { summary: 'Retry a failed job', tag: 'Sketches' },
  'POST /api/sketches/:id/confirm': {
    summary: 'Confirm the reviewed model and create the diagram',
    tag: 'Sketches',
    body: confirmBody,
  },
  'DELETE /api/sketches/:id': { summary: 'Delete a sketch job', tag: 'Sketches' },

  'POST /api/share/:token/open': {
    summary: 'Open a shared diagram (public; send {password} for protected links)',
    tag: 'Shared links',
    body: z.object({ password: z.string().optional() }),
  },
};

/** Registers a hook that records every route; call before any route is declared. */
export function trackRoutes(app: FastifyInstance): RouteInfo[] {
  const routes: RouteInfo[] = [];
  app.addHook('onRoute', (opts) => {
    const handlers = ([] as unknown[]).concat(opts.preHandler ?? []);
    const guarded = handlers.find(
      (h): h is object => typeof h === 'function' && PERMISSION_KEY in (h as object),
    );
    const permission = guarded
      ? ((guarded as Record<symbol, string | null>)[PERMISSION_KEY] ?? null)
      : undefined;
    for (const method of ([] as string[]).concat(opts.method)) {
      if (method === 'HEAD' || method === 'OPTIONS') continue;
      routes.push({ method, url: opts.url, permission });
    }
  });
  return routes;
}

/** Routes an API token (or a visitor) can call, i.e. the public surface of this API. */
export const isDocumented = (r: RouteInfo): boolean =>
  r.url.startsWith('/api/') &&
  ((typeof r.permission === 'string' &&
    (TOKEN_SCOPES as readonly string[]).includes(r.permission)) ||
    r.url === '/api/share/:token/open' ||
    r.url === '/api/health');

const toOpenApiPath = (url: string) => url.replace(/:(\w+)/g, '{$1}');

const schemaOf = (s: ZodType): unknown => {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(s, { unrepresentable: 'any' }) as Record<
    string,
    unknown
  >;
  return rest;
};

export function buildSpec(routes: RouteInfo[]): Record<string, unknown> {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const r of routes.filter(isDocumented)) {
    const op = OPERATIONS[`${r.method} ${r.url}`];
    if (!op) continue;
    const params = [...r.url.matchAll(/:(\w+)/g)].map((m) => ({
      name: m[1],
      in: 'path',
      required: true,
      schema: { type: 'string' },
    }));
    const isPublic = r.permission === undefined;
    const operation: Record<string, unknown> = {
      summary: op.summary,
      tags: [op.tag],
      operationId: `${r.method.toLowerCase()}_${r.url.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '')}`,
      parameters: params,
      security: isPublic ? [] : [{ bearerAuth: [r.permission] }],
      responses: {
        '200': { description: 'Success' },
        '400': { $ref: '#/components/responses/Error' },
        ...(isPublic ? {} : { '401': { $ref: '#/components/responses/Error' } }),
        '403': { $ref: '#/components/responses/Error' },
        '404': { $ref: '#/components/responses/Error' },
      },
    };
    if (op.body) {
      operation.requestBody = {
        required: true,
        content: { 'application/json': { schema: schemaOf(op.body) } },
      };
    }
    if (op.query) {
      const props =
        (schemaOf(op.query) as { properties?: Record<string, unknown> }).properties ?? {};
      (operation.parameters as unknown[]).push(
        ...Object.entries(props).map(([name, schema]) => ({
          name,
          in: 'query',
          required: false,
          schema,
        })),
      );
    }
    (paths[toOpenApiPath(r.url)] ??= {})[r.method.toLowerCase()] = operation;
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'BigPicture API',
      version: '1.0.0',
      description:
        'Endpoints available to API tokens (create one under Settings → API tokens) and to share-link visitors. ' +
        'Send `Authorization: Bearer bpt_…`. Token scopes: diagrams.read, diagrams.write, comments.write. ' +
        'Administration, approvals, sharing and token management need a signed-in session and are not part of this API. ' +
        'Errors look like {"error":{"code","message"}}. AI-generated output is always a draft for human review.',
    },
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      responses: {
        Error: {
          description: 'Error',
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  error: {
                    type: 'object',
                    properties: { code: { type: 'string' }, message: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Self-contained page (no scripts) so it works under the strict CSP. */
export function renderDocs(spec: Record<string, unknown>): string {
  const info = spec.info as { title: string; description: string };
  const paths = spec.paths as Record<string, Record<string, Record<string, unknown>>>;
  const byTag = new Map<string, string[]>();
  for (const [path, ops] of Object.entries(paths)) {
    for (const [method, op] of Object.entries(ops)) {
      const tag = (op.tags as string[])[0] ?? 'Other';
      const scope = (op.security as { bearerAuth: string[] }[])[0]?.bearerAuth[0];
      const body = (op.requestBody as { content: Record<string, { schema: unknown }> } | undefined)
        ?.content['application/json']?.schema;
      const html = `<section><h3><code class="m ${esc(method)}">${esc(method.toUpperCase())}</code> <code>${esc(path)}</code></h3>
<p>${esc(String(op.summary))} <em>${scope ? `scope: ${esc(scope)}` : 'public'}</em></p>${
        body
          ? `<details><summary>Request body</summary><pre>${esc(JSON.stringify(body, null, 2))}</pre></details>`
          : ''
      }</section>`;
      byTag.set(tag, [...(byTag.get(tag) ?? []), html]);
    }
  }
  const groups = [...byTag].map(([tag, items]) => `<h2>${esc(tag)}</h2>${items.join('')}`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(info.title)}</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1e293b}
code{background:#f1f5f9;padding:.1rem .3rem;border-radius:4px}.m{font-weight:700}.get{color:#047857}.post{color:#1d4ed8}.put,.patch{color:#b45309}.delete{color:#b91c1c}
section{border-bottom:1px solid #e2e8f0;padding:.25rem 0}pre{background:#f8fafc;padding:.75rem;overflow:auto;border-radius:6px}h3{margin:.5rem 0 0;font-size:1rem}</style></head>
<body><h1>${esc(info.title)}</h1><p>${esc(info.description)}</p>
<p><a href="/api/openapi.json">openapi.json</a></p>${groups}</body></html>`;
}

export function openApiRoutes(app: FastifyInstance, routes: RouteInfo[]): void {
  let cached: Record<string, unknown> | null = null;
  const spec = () => (cached ??= buildSpec(routes));
  app.get('/api/openapi.json', () => spec());
  app.get('/api/docs', (_request, reply) => {
    void reply.type('text/html; charset=utf-8');
    return renderDocs(spec());
  });
}
