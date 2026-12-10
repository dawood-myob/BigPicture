import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { GroupData, NodeData } from '../lib/flow';

const TYPE_STYLES: Record<string, string> = {
  start: 'border-green-500 bg-green-50 rounded-full',
  end: 'border-rose-500 bg-rose-50 rounded-full',
  decision: 'border-amber-500 bg-amber-50 rounded-xl',
  process: 'border-indigo-400 bg-white rounded-md',
  person: 'border-sky-500 bg-sky-50 rounded-full',
  database: 'border-slate-500 bg-slate-100 rounded-b-3xl rounded-t-md',
  service: 'border-violet-500 bg-violet-50 rounded-md',
  queue: 'border-teal-500 bg-teal-50 rounded-md',
  external: 'border-slate-400 border-dashed bg-slate-50 rounded-md',
  note: 'border-yellow-400 bg-yellow-50 rounded-sm',
};

export function DiagramNodeView({ data, selected }: NodeProps) {
  const d = data as NodeData;
  const style = TYPE_STYLES[d.type] ?? 'border-slate-400 bg-white rounded-md';
  return (
    <div
      className={`relative flex h-14 w-[170px] flex-col items-center justify-center border-2 px-3 text-center shadow-sm ${style} ${selected ? 'ring-2 ring-indigo-500 ring-offset-1' : ''} ${d.ambiguous ? 'outline-2 outline-dashed outline-amber-500' : ''}`}
    >
      <Handle type="target" position={Position.Top} />
      <Handle type="target" position={Position.Left} />
      <span className="line-clamp-2 text-sm font-medium leading-tight text-slate-900">
        {d.label || 'Untitled'}
      </span>
      {d.type !== 'default' && (
        <span className="text-[10px] uppercase tracking-wide text-slate-500">{d.type}</span>
      )}
      {d.ambiguous && (
        <span
          title="Low confidence – needs review"
          className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-amber-500 text-xs font-bold text-white"
        >
          ?
        </span>
      )}
      <Handle type="source" position={Position.Bottom} />
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

export function GroupNodeView({ data, selected }: NodeProps) {
  const d = data as GroupData;
  return (
    <div
      className={`h-full w-full rounded-lg border-2 border-dashed ${selected ? 'border-indigo-500 bg-indigo-50/40' : 'border-slate-300 bg-slate-100/50'}`}
    >
      <span className="absolute left-2 top-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
        {d.label}
      </span>
    </div>
  );
}

export const nodeTypes = { diagram: DiagramNodeView, group: GroupNodeView };
