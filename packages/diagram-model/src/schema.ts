import { z } from 'zod';

export const SCHEMA_VERSION = 1;

export const DIAGRAM_KINDS = [
  'generic',
  'orgchart',
  'architecture',
  'c4',
  'dataflow',
  'infrastructure',
  'flowchart',
  'bpmn',
  'swimlane',
  'decisiontree',
  'mindmap',
] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];

const id = z.string().min(1).max(100);
const confidence = z.number().min(0).max(1);

export const PositionSchema = z.object({ x: z.number(), y: z.number() });
export const SizeSchema = z.object({ width: z.number().positive(), height: z.number().positive() });

export const NodeSchema = z.object({
  id,
  label: z.string().max(500),
  /** Free-form semantic type, e.g. process, decision, person, service, database, queue, external. */
  type: z.string().max(100).default('default'),
  description: z.string().max(5000).optional(),
  position: PositionSchema.default({ x: 0, y: 0 }),
  size: SizeSchema.optional(),
  groupId: id.optional(),
  properties: z.record(z.string(), z.string()).optional(),
  confidence: confidence.default(1),
  source: z.enum(['ai', 'user']).default('user'),
});
export type DiagramNode = z.infer<typeof NodeSchema>;

export const EdgeSchema = z.object({
  id,
  source: id,
  target: id,
  label: z.string().max(500).optional(),
  type: z.string().max(100).default('default'),
  directed: z.boolean().default(true),
  confidence: confidence.default(1),
});
export type DiagramEdge = z.infer<typeof EdgeSchema>;

export const GroupSchema = z.object({
  id,
  label: z.string().max(500),
  type: z.string().max(100).default('group'),
  parentId: id.optional(),
  confidence: confidence.default(1),
});
export type DiagramGroup = z.infer<typeof GroupSchema>;

export const AmbiguitySchema = z.object({
  id,
  targetType: z.enum(['node', 'edge', 'group', 'diagram']),
  targetId: id.optional(),
  question: z.string().min(1).max(1000),
  reason: z.string().max(1000).optional(),
  suggestions: z.array(z.string().max(500)).max(10).default([]),
  resolved: z.boolean().default(false),
  resolution: z.string().max(1000).optional(),
});
export type Ambiguity = z.infer<typeof AmbiguitySchema>;

const BaseDiagramSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION).default(SCHEMA_VERSION),
  kind: z.enum(DIAGRAM_KINDS).default('generic'),
  title: z.string().max(300).default('Untitled diagram'),
  description: z.string().max(10000).optional(),
  nodes: z.array(NodeSchema).max(2000).default([]),
  edges: z.array(EdgeSchema).max(5000).default([]),
  groups: z.array(GroupSchema).max(500).default([]),
  ambiguities: z.array(AmbiguitySchema).max(500).default([]),
});

export const DiagramSchema = BaseDiagramSchema.superRefine((d, ctx) => {
  for (const issue of findIntegrityIssues(d as DiagramInput)) {
    ctx.addIssue({ code: 'custom', message: issue.message, path: issue.path });
  }
});

export type Diagram = z.infer<typeof BaseDiagramSchema>;
type DiagramInput = Pick<Diagram, 'nodes' | 'edges' | 'groups'>;

export interface IntegrityIssue {
  message: string;
  path: (string | number)[];
}

/** Referential checks that a plain schema cannot express: unique ids, valid references, no group cycles. */
export function findIntegrityIssues(d: DiagramInput): IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];
  const nodeIds = new Set<string>();
  const groupIds = new Set<string>();
  const edgeIds = new Set<string>();

  d.nodes.forEach((n, i) => {
    if (nodeIds.has(n.id))
      issues.push({ message: `Duplicate node id "${n.id}"`, path: ['nodes', i, 'id'] });
    nodeIds.add(n.id);
  });
  d.groups.forEach((g, i) => {
    if (groupIds.has(g.id))
      issues.push({ message: `Duplicate group id "${g.id}"`, path: ['groups', i, 'id'] });
    groupIds.add(g.id);
  });
  d.edges.forEach((e, i) => {
    if (edgeIds.has(e.id))
      issues.push({ message: `Duplicate edge id "${e.id}"`, path: ['edges', i, 'id'] });
    edgeIds.add(e.id);
    if (!nodeIds.has(e.source))
      issues.push({
        message: `Edge "${e.id}" has unknown source "${e.source}"`,
        path: ['edges', i, 'source'],
      });
    if (!nodeIds.has(e.target))
      issues.push({
        message: `Edge "${e.id}" has unknown target "${e.target}"`,
        path: ['edges', i, 'target'],
      });
  });
  d.nodes.forEach((n, i) => {
    if (n.groupId && !groupIds.has(n.groupId)) {
      issues.push({
        message: `Node "${n.id}" references unknown group "${n.groupId}"`,
        path: ['nodes', i, 'groupId'],
      });
    }
  });
  d.groups.forEach((g, i) => {
    if (g.parentId && !groupIds.has(g.parentId)) {
      issues.push({
        message: `Group "${g.id}" references unknown parent "${g.parentId}"`,
        path: ['groups', i, 'parentId'],
      });
    }
  });

  const parent = new Map(d.groups.map((g) => [g.id, g.parentId]));
  d.groups.forEach((g, i) => {
    const seen = new Set<string>([g.id]);
    let cur = g.parentId;
    while (cur) {
      if (seen.has(cur)) {
        issues.push({
          message: `Group "${g.id}" is part of a cycle`,
          path: ['groups', i, 'parentId'],
        });
        break;
      }
      seen.add(cur);
      cur = parent.get(cur);
    }
  });
  return issues;
}
