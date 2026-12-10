import type { ChangeEntry } from '@bigpicture/diagram-model';
import type { DiagramStatus } from './types';

export type { ChangeEntry };

export interface VersionInfo {
  version: number;
  label: string | null;
  kind: 'auto' | 'manual' | 'restore' | string;
  authorName: string | null;
  createdAt: string;
  isCurrent: boolean;
  approved: boolean;
}

export interface VersionDiff {
  from: number;
  to: number;
  isEmpty: boolean;
  changes: ChangeEntry[];
}

export interface CommentDto {
  id: string;
  nodeId: string | null;
  body: string;
  authorName: string;
  mine: boolean;
  resolved: boolean;
  resolvedByName: string | null;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  userName: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface Category {
  id: string;
  name: string;
  count: number;
}

export interface TagCount {
  tag: string;
  count: number;
}

export interface DiagramFilter {
  q: string;
  status: DiagramStatus | '';
  categoryId: string;
  tag: string;
}
