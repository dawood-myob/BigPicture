import type { Db } from './types.js';

export interface Migration {
  id: number;
  name: string;
  sql: string;
}

const core: Migration = {
  id: 1,
  name: 'core',
  sql: `
CREATE TABLE companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('superadmin','admin','editor','viewer')),
  password_hash TEXT NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  disabled BOOLEAN NOT NULL DEFAULT FALSE,
  failed_logins INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  link_group TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((role = 'superadmin' AND company_id IS NULL) OR (role <> 'superadmin' AND company_id IS NOT NULL))
);
CREATE UNIQUE INDEX ux_users_company_username ON users (COALESCE(company_id, ''), username_key);
CREATE INDEX ix_users_company ON users (company_id);
CREATE INDEX ix_users_link_group ON users (link_group) WHERE link_group IS NOT NULL;

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX ix_sessions_user ON sessions (user_id);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (company_id, name)
);

CREATE TABLE diagrams (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','in_review','approved')),
  category_id TEXT REFERENCES categories(id) ON DELETE SET NULL,
  model JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_by_name TEXT,
  updated_by TEXT,
  updated_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_diagrams_company ON diagrams (company_id, updated_at DESC);

CREATE TABLE diagram_versions (
  id TEXT PRIMARY KEY,
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  model JSONB NOT NULL,
  label TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('auto','manual','restore','ai','import')),
  author_id TEXT,
  author_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (diagram_id, version)
);

CREATE TABLE audit_log (
  id BIGSERIAL PRIMARY KEY,
  company_id TEXT REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  details JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_company ON audit_log (company_id, id DESC);
CREATE INDEX ix_audit_target ON audit_log (target_type, target_id, id DESC);
`,
};

const ai: Migration = {
  id: 2,
  name: 'ai',
  sql: `
CREATE TABLE ai_providers (
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  model TEXT,
  endpoint TEXT,
  deployment TEXT,
  api_version TEXT,
  key_enc TEXT,
  key_hint TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (company_id, provider)
);
CREATE UNIQUE INDEX ux_ai_default ON ai_providers (company_id) WHERE is_default;

CREATE TABLE ai_usage (
  id BIGSERIAL PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT,
  provider TEXT NOT NULL,
  model TEXT,
  purpose TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd NUMERIC(12,6),
  ok BOOLEAN NOT NULL,
  error_kind TEXT,
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_ai_usage_company ON ai_usage (company_id, created_at DESC);
`,
};

const sketches: Migration = {
  id: 3,
  name: 'sketches',
  sql: `
CREATE TABLE sketches (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  storage_key TEXT NOT NULL,
  content_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','processing','review','completed','failed')),
  error TEXT,
  provider TEXT,
  model TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  result JSONB,
  diagram_id TEXT,
  created_by TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_sketches_company ON sketches (company_id, created_at DESC);
CREATE INDEX ix_sketches_open ON sketches (status) WHERE status IN ('queued','processing');
`,
};

const insights: Migration = {
  id: 4,
  name: 'insights',
  sql: `
CREATE TABLE diagram_docs (
  id TEXT PRIMARY KEY,
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  diagram_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  content JSONB NOT NULL,
  markdown TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  dropped_refs INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_diagram_docs_diagram ON diagram_docs (diagram_id, created_at DESC);

CREATE TABLE chat_messages (
  id TEXT PRIMARY KEY,
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user','assistant')),
  content TEXT NOT NULL,
  action TEXT,
  diagram_version INTEGER NOT NULL,
  provider TEXT,
  model TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_chat_messages_thread ON chat_messages (diagram_id, user_id, created_at);
`,
};

const repository: Migration = {
  id: 5,
  name: 'repository',
  sql: `
ALTER TABLE diagrams ADD COLUMN search_text TEXT NOT NULL DEFAULT '';
ALTER TABLE diagrams ADD COLUMN status_note TEXT;
ALTER TABLE diagrams ADD COLUMN status_by_name TEXT;
ALTER TABLE diagrams ADD COLUMN status_at TIMESTAMPTZ;
ALTER TABLE diagrams ADD COLUMN approved_version INTEGER;

UPDATE diagrams SET search_text = title || E'\\n' || COALESCE(
  (SELECT string_agg(n->>'label', E'\\n') FROM jsonb_array_elements(model->'nodes') AS n), '');
CREATE INDEX ix_diagrams_fts ON diagrams USING GIN (to_tsvector('simple', search_text));

CREATE TABLE diagram_tags (
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (diagram_id, tag)
);
CREATE INDEX ix_diagram_tags_company ON diagram_tags (company_id, tag);

CREATE TABLE diagram_comments (
  id TEXT PRIMARY KEY,
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  node_id TEXT,
  body TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_name TEXT NOT NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_diagram_comments_diagram ON diagram_comments (diagram_id, created_at);
`,
};

const commentOrder: Migration = {
  id: 6,
  name: 'comment_order',
  // Comments created in the same millisecond still need a stable order.
  sql: `
ALTER TABLE diagram_comments ADD COLUMN seq BIGSERIAL;
CREATE INDEX ix_diagram_comments_order ON diagram_comments (diagram_id, seq);
`,
};

const publishing: Migration = {
  id: 7,
  name: 'publishing',
  sql: `
CREATE TABLE api_tokens (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  scopes JSONB NOT NULL,
  expires_at TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_api_tokens_company ON api_tokens (company_id, created_at DESC);

CREATE TABLE share_links (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  token_enc TEXT NOT NULL,
  access TEXT NOT NULL CHECK (access IN ('public','password')),
  password_hash TEXT,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_by_name TEXT,
  view_count INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_share_links_diagram ON share_links (diagram_id, created_at DESC);

CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  secret_enc TEXT,
  events JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_integrations_company ON integrations (company_id);

CREATE TABLE integration_deliveries (
  id BIGSERIAL PRIMARY KEY,
  integration_id TEXT NOT NULL REFERENCES integrations(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  ok BOOLEAN NOT NULL,
  http_status INTEGER,
  error TEXT,
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_integration_deliveries ON integration_deliveries (integration_id, id DESC);
`,
};

const artefacts: Migration = {
  id: 8,
  name: 'artefacts',
  sql: `
CREATE TABLE diagram_artefacts (
  id TEXT PRIMARY KEY,
  diagram_id TEXT NOT NULL REFERENCES diagrams(id) ON DELETE CASCADE,
  company_id TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  diagram_version INTEGER NOT NULL,
  title TEXT NOT NULL,
  content JSONB NOT NULL,
  markdown TEXT NOT NULL,
  warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
  dropped_refs INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  created_by TEXT,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ix_diagram_artefacts_diagram ON diagram_artefacts (diagram_id, kind, created_at DESC);
`,
};

export const migrations: Migration[] = [
  core,
  ai,
  sketches,
  insights,
  repository,
  commentOrder,
  publishing,
  artefacts,
];

export async function migrate(db: Db): Promise<number> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  );
  const applied = new Set(
    (await db.query<{ id: number }>('SELECT id FROM schema_migrations')).map((r) => r.id),
  );
  let count = 0;
  for (const m of migrations) {
    if (applied.has(m.id)) continue;
    await db.tx(async (q) => {
      await q.exec(m.sql);
      await q.query('INSERT INTO schema_migrations (id, name) VALUES ($1, $2)', [m.id, m.name]);
    });
    count++;
  }
  return count;
}
