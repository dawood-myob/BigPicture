import type { Role } from './types';
import type { DiagramStatus } from './types';

export const STATUS_LABEL: Record<DiagramStatus, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
};
export const STATUS_TONE = { draft: 'slate', in_review: 'amber', approved: 'green' } as const;

export interface StatusAction {
  to: DiagramStatus;
  label: string;
  /** Whether the person is asked for a note (a reason for the decision). */
  askNote: boolean;
  tone: 'primary' | 'secondary' | 'danger';
}

const canApprove = (role: Role | undefined) => role === 'admin';
const canEdit = (role: Role | undefined) =>
  role === 'admin' || role === 'editor' || role === 'superadmin';

/** The status changes the person may make next. Mirrors the rules the server enforces. */
export function statusActions(status: DiagramStatus, role: Role | undefined): StatusAction[] {
  if (!canEdit(role)) return [];
  if (status === 'draft')
    return [{ to: 'in_review', label: 'Send for review', askNote: true, tone: 'primary' }];
  if (status === 'in_review') {
    const actions: StatusAction[] = [];
    if (canApprove(role))
      actions.push({ to: 'approved', label: 'Approve', askNote: true, tone: 'primary' });
    actions.push({
      to: 'draft',
      label: canApprove(role) ? 'Request changes' : 'Withdraw',
      askNote: true,
      tone: 'secondary',
    });
    return actions;
  }
  return canApprove(role)
    ? [{ to: 'draft', label: 'Reopen as draft', askNote: true, tone: 'secondary' }]
    : [];
}

/** Splits a search snippet on its ⟦ ⟧ markers so the hits can be rendered without raw HTML. */
export function splitSnippet(snippet: string): { text: string; hit: boolean }[] {
  const parts: { text: string; hit: boolean }[] = [];
  let hit = false;
  for (const piece of snippet.split(/([⟦⟧])/u)) {
    if (piece === '⟦') hit = true;
    else if (piece === '⟧') hit = false;
    else if (piece) parts.push({ text: piece, hit });
  }
  return parts;
}

const ACTION_LABEL: Record<string, string> = {
  'diagram.create': 'created the diagram',
  'diagram.update': 'edited the diagram',
  'diagram.meta': 'changed the details',
  'diagram.delete': 'deleted the diagram',
  'diagram.status': 'changed the review status',
  'diagram.version': 'saved a named version',
  'diagram.restore': 'restored a version',
  'diagram.tags': 'changed the tags',
  'diagram.import': 'imported a diagram',
  'diagram.export': 'exported the diagram',
  'diagram.transform': 'converted the diagram',
  'comment.create': 'added a comment',
  'comment.delete': 'deleted a comment',
};

/** A short sentence for an audit entry; unknown actions fall back to their technical name. */
export function describeAudit(action: string, details: Record<string, unknown> | null): string {
  const base = ACTION_LABEL[action] ?? action;
  if (action === 'diagram.status' && details?.reason === 'edited')
    return `returned to draft because it was edited (was ${String(details.from).replace('_', ' ')})`;
  if (action === 'diagram.status' && details?.from && details?.to)
    return `${base} from ${String(details.from).replace('_', ' ')} to ${String(details.to).replace('_', ' ')}`;
  if (action === 'diagram.restore' && details?.version)
    return `${base} (version ${String(details.version)})`;
  if (action === 'diagram.version' && details?.label) return `${base} “${String(details.label)}”`;
  return base;
}

/** Plain-language lines for a version comparison. */
export function describeChange(c: {
  element: string;
  label: string;
  change: string;
  fields: string[];
}): string {
  const what = c.element === 'diagram' ? 'Diagram' : `${c.element} “${c.label}”`;
  const verb = c.change === 'changed' ? 'changed' : c.change;
  const fields = c.change === 'changed' && c.fields.length ? ` (${c.fields.join(', ')})` : '';
  return `${what[0]?.toUpperCase() ?? ''}${what.slice(1)} ${verb}${fields}`;
}
