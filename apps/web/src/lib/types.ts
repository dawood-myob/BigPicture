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
