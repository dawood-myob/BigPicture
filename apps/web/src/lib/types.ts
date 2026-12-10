import type { Diagram, DiagramKind } from '@bigpicture/diagram-model';

export type Role = 'superadmin' | 'admin' | 'editor' | 'viewer';
export type DiagramStatus = 'draft' | 'in_review' | 'approved';

export interface User {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  companyId: string | null;
  companySlug: string | null;
  companyName: string | null;
  mustChangePassword: boolean;
}

export interface LinkedAccount {
  userId: string;
  companyName: string;
  companySlug: string;
  role: Role;
  username: string;
  current: boolean;
}

export interface DiagramSummary {
  id: string;
  title: string;
  kind: DiagramKind;
  status: DiagramStatus;
  categoryId: string | null;
  version: number;
  nodeCount: number;
  updatedByName: string | null;
  updatedAt: string;
  tags: string[];
  /** Search hit with the matching words wrapped in ⟦ ⟧; only present for searches. */
  snippet?: string;
}

export interface DiagramDto {
  id: string;
  title: string;
  kind: DiagramKind;
  status: DiagramStatus;
  categoryId: string | null;
  version: number;
  model: Diagram;
  createdByName: string | null;
  updatedByName: string | null;
  statusNote: string | null;
  statusByName: string | null;
  statusAt: string | null;
  approvedVersion: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  disabled: boolean;
  mustChangePassword: boolean;
  linked?: boolean;
  lastLoginAt?: string | null;
}

export interface Company {
  id: string;
  name: string;
  slug: string;
  disabled: boolean;
  userCount: number;
  diagramCount: number;
}

export const canWrite = (role: Role | undefined) =>
  role === 'superadmin' || role === 'admin' || role === 'editor';

export type SketchStatus = 'queued' | 'processing' | 'review' | 'completed' | 'failed';

export interface SketchSummary {
  id: string;
  title: string;
  status: SketchStatus;
  error: string | null;
  provider: string | null;
  model: string | null;
  contentType: string;
  sizeBytes: number;
  diagramId: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SketchDetail extends SketchSummary {
  result: {
    diagram: Diagram;
    summary: string | null;
    usage: { inputTokens: number; outputTokens: number };
    attempts: number;
  } | null;
}

export interface DocSummary {
  id: string;
  diagramId: string;
  diagramVersion: number;
  stale: boolean;
  title: string;
  provider: string;
  model: string;
  createdByName: string | null;
  createdAt: string;
}
export interface DocDetail extends DocSummary {
  markdown: string;
  droppedRefs: number;
}
export type ChatAction = 'explain' | 'gaps' | 'simplify' | 'improve';
export interface ChatMessageDto {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  action: ChatAction | null;
  diagramVersion: number;
  provider: string | null;
  model: string | null;
  createdAt: string;
}

export type ArtefactKind = 'requirements' | 'tests' | 'terraform' | 'kubernetes' | 'openapi';
export interface ArtefactSummary {
  id: string;
  diagramId: string;
  kind: ArtefactKind;
  diagramVersion: number;
  stale: boolean;
  title: string;
  provider: string;
  model: string;
  createdByName: string | null;
  createdAt: string;
}
export interface ArtefactDetail extends ArtefactSummary {
  markdown: string;
  warnings: string[];
  droppedRefs: number;
  files: string[];
}

export interface KnowledgeEntity {
  key: string;
  label: string;
  types: string[];
  diagramCount: number;
  occurrences: { diagramId: string; nodeId: string; type: string }[];
  connectedTo: { label: string; count: number }[];
}
export interface KnowledgeGraph {
  diagrams: {
    id: string;
    title: string;
    kind: string;
    status: string;
    version: number;
    nodeCount: number;
    sharedEntities: number;
  }[];
  entities: KnowledgeEntity[];
  links: { a: string; b: string; weight: number; shared: string[] }[];
  truncated: boolean;
  note: string;
}
