import { DIAGRAM_KINDS, type Diagram, type DiagramKind } from '@bigpicture/diagram-model';
import { Button, Field, Input, Select } from '../ui';

export const NODE_TYPES = [
  'default',
  'process',
  'decision',
  'start',
  'end',
  'person',
  'service',
  'database',
  'queue',
  'external',
  'note',
];

export interface InspectorProps {
  diagram: Diagram;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  selectedGroupId: string | null;
  readOnly: boolean;
  onChange: (fn: (d: Diagram) => Diagram, key?: string) => void;
  onDeleteSelection: () => void;
  onUngroup: (groupId: string) => void;
}

export function Inspector(p: InspectorProps) {
  const { diagram: d, readOnly } = p;
  const node = p.selectedNodeId ? d.nodes.find((n) => n.id === p.selectedNodeId) : undefined;
  const edge = p.selectedEdgeId ? d.edges.find((e) => e.id === p.selectedEdgeId) : undefined;
  const group = p.selectedGroupId ? d.groups.find((g) => g.id === p.selectedGroupId) : undefined;

  return (
    <aside
      aria-label="Properties"
      className="w-72 shrink-0 space-y-3 overflow-y-auto border-l border-slate-200 bg-white p-3"
    >
      {node ? (
        <>
          <h2 className="text-sm font-semibold">Node</h2>
          <Field label="Label">
            <Input
              key={node.id}
              value={node.label}
              disabled={readOnly}
              maxLength={500}
              onChange={(e) =>
                p.onChange(
                  (x) => ({
                    ...x,
                    nodes: x.nodes.map((n) =>
                      n.id === node.id ? { ...n, label: e.target.value } : n,
                    ),
                  }),
                  `label:${node.id}`,
                )
              }
            />
          </Field>
          <Field label="Type">
            <Input
              list="node-types"
              value={node.type}
              disabled={readOnly}
              maxLength={100}
              onChange={(e) =>
                p.onChange(
                  (x) => ({
                    ...x,
                    nodes: x.nodes.map((n) =>
                      n.id === node.id ? { ...n, type: e.target.value || 'default' } : n,
                    ),
                  }),
                  `type:${node.id}`,
                )
              }
            />
            <datalist id="node-types">
              {NODE_TYPES.map((t) => (
                <option key={t} value={t} />
              ))}
            </datalist>
          </Field>
          <Field label="Description">
            <textarea
              className="min-h-20 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              value={node.description ?? ''}
              disabled={readOnly}
              maxLength={5000}
              onChange={(e) =>
                p.onChange(
                  (x) => ({
                    ...x,
                    nodes: x.nodes.map((n) =>
                      n.id === node.id ? withDescription(n, e.target.value) : n,
                    ),
                  }),
                  `desc:${node.id}`,
                )
              }
            />
          </Field>
          {node.source === 'ai' && (
            <p className="text-xs text-slate-500">
              Detected by AI · confidence {Math.round(node.confidence * 100)}%
            </p>
          )}
          {!readOnly && (
            <Button variant="danger" onClick={p.onDeleteSelection}>
              Delete node
            </Button>
          )}
        </>
      ) : edge ? (
        <>
          <h2 className="text-sm font-semibold">Connection</h2>
          <Field label="Label">
            <Input
              key={edge.id}
              value={edge.label ?? ''}
              disabled={readOnly}
              maxLength={500}
              onChange={(e) =>
                p.onChange(
                  (x) => ({
                    ...x,
                    edges: x.edges.map((c) =>
                      c.id === edge.id ? withLabel(c, e.target.value) : c,
                    ),
                  }),
                  `elabel:${edge.id}`,
                )
              }
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={edge.directed}
              disabled={readOnly}
              onChange={(e) =>
                p.onChange((x) => ({
                  ...x,
                  edges: x.edges.map((c) =>
                    c.id === edge.id ? { ...c, directed: e.target.checked } : c,
                  ),
                }))
              }
            />
            Show arrow
          </label>
          {!readOnly && (
            <Button variant="danger" onClick={p.onDeleteSelection}>
              Delete connection
            </Button>
          )}
        </>
      ) : group ? (
        <>
          <h2 className="text-sm font-semibold">Group</h2>
          <Field label="Label">
            <Input
              key={group.id}
              value={group.label}
              disabled={readOnly}
              maxLength={500}
              onChange={(e) =>
                p.onChange(
                  (x) => ({
                    ...x,
                    groups: x.groups.map((g) =>
                      g.id === group.id ? { ...g, label: e.target.value } : g,
                    ),
                  }),
                  `glabel:${group.id}`,
                )
              }
            />
          </Field>
          {!readOnly && (
            <Button variant="secondary" onClick={() => p.onUngroup(group.id)}>
              Ungroup
            </Button>
          )}
        </>
      ) : (
        <>
          <h2 className="text-sm font-semibold">Diagram</h2>
          <Field label="Title">
            <Input
              value={d.title}
              disabled={readOnly}
              maxLength={300}
              onChange={(e) => p.onChange((x) => ({ ...x, title: e.target.value }), 'title')}
            />
          </Field>
          <Field label="Type">
            <Select
              value={d.kind}
              disabled={readOnly}
              onChange={(e) => p.onChange((x) => ({ ...x, kind: e.target.value as DiagramKind }))}
            >
              {DIAGRAM_KINDS.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </Select>
          </Field>
          <p className="text-xs text-slate-500">
            {d.nodes.length} nodes · {d.edges.length} connections · {d.groups.length} groups
          </p>
          <p className="text-xs text-slate-500">
            Select a node, connection or group to edit it. Drag from a node's handle to another node
            to connect them.
          </p>
        </>
      )}
    </aside>
  );
}

function withDescription<T extends { description?: string | undefined }>(n: T, value: string): T {
  const { description: _old, ...rest } = n;
  return (value ? { ...rest, description: value } : rest) as T;
}

function withLabel<T extends { label?: string | undefined }>(n: T, value: string): T {
  const { label: _old, ...rest } = n;
  return (value ? { ...rest, label: value } : rest) as T;
}
