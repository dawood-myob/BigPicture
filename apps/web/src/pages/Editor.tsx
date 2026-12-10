import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useAuth } from '../auth';
import { diagramToFlow } from '../lib/flow';
import { api } from '../lib/api';
import { useResource } from '../lib/useResource';
import { canWrite, type DiagramDto } from '../lib/types';
import { Button, ErrorText, Spinner } from '../ui';
import { CommentsPanel } from '../editor/CommentsPanel';
import { DetailsPanel } from '../editor/DetailsPanel';
import { ExportMenu } from '../editor/ExportMenu';
import { Inspector } from '../editor/Inspector';
import { nodeTypes } from '../editor/nodes';
import { ReviewBar } from '../editor/ReviewBar';
import { SharePanel } from '../editor/SharePanel';
import { useDiagramEditor } from '../editor/useDiagramEditor';
import { useLiveSession } from '../editor/useLiveSession';
import type { Peer } from '../lib/live';

const SAVE_LABEL = {
  saved: 'All changes saved',
  dirty: 'Unsaved changes…',
  saving: 'Saving…',
  error: 'Save failed – retrying',
  conflict: 'Conflict',
} as const;

type Panel = 'inspector' | 'comments' | 'details' | 'share';

const linkClass =
  'rounded-lg px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500';

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? '')
    .join('') || '?';

function Presence({ peers }: { peers: Peer[] }) {
  if (peers.length === 0) return null;
  return (
    <ul aria-label="Other people in this diagram" className="flex -space-x-1">
      {peers.map((p) => (
        <li
          key={p.id}
          title={p.name}
          style={{ backgroundColor: p.color }}
          className="grid h-7 w-7 place-items-center rounded-full border-2 border-white text-[10px] font-semibold text-white"
        >
          <span aria-hidden="true">{initials(p.name)}</span>
          <span className="sr-only">{p.name}</span>
        </li>
      ))}
    </ul>
  );
}

const CONNECTION_LABEL = {
  connecting: 'Connecting…',
  reconnecting: 'Connection lost – reconnecting…',
  ended: 'Live session ended',
} as const;

function EditorInner({
  dto,
  readOnly,
  onReload,
}: {
  dto: DiagramDto;
  readOnly: boolean;
  onReload: () => void;
}) {
  const { user } = useAuth();
  const live = useLiveSession(dto.id, user?.displayName ?? 'Someone', !readOnly);
  const ed = useDiagramEditor(dto, readOnly, live);
  const liveStatus = live.snapshot.status;
  const rest = liveStatus === 'unavailable';
  const locked = !ed.canEdit;
  const [panel, setPanel] = useState<Panel>('inspector');
  const [sheet, setSheet] = useState(false);
  const { screenToFlowPosition, fitView } = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const { nodes, edges } = diagramToFlow(ed.diagram, ed.selection);
  const selectedNode = ed.selectedNodeIds.length === 1 ? (ed.selectedNodeIds[0] ?? null) : null;
  const connectionText = rest
    ? readOnly
      ? 'Read only'
      : SAVE_LABEL[ed.saveState]
    : liveStatus === 'live'
      ? readOnly
        ? 'Read only · live'
        : 'Live · changes are saved automatically'
      : CONNECTION_LABEL[liveStatus];
  const connectionBad = rest
    ? ed.saveState === 'error' || ed.saveState === 'conflict'
    : liveStatus === 'reconnecting' || liveStatus === 'ended';

  const addNodeInView = () => {
    const rect = wrapper.current?.getBoundingClientRect();
    const center = rect
      ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
      : { x: 400, y: 300 };
    const p = screenToFlowPosition(center);
    ed.addNodeAt({ x: p.x - 85 + Math.random() * 40, y: p.y - 28 + Math.random() * 40 });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return;
    if (!(e.ctrlKey || e.metaKey)) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault();
      ed.undo();
    } else if (k === 'y' || (k === 'z' && e.shiftKey)) {
      e.preventDefault();
      ed.redo();
    }
  };

  return (
    <div className="flex h-full flex-col" onKeyDown={onKeyDown}>
      <div
        role="toolbar"
        aria-label="Diagram tools"
        className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-3 py-2 sm:gap-2 max-sm:[&_button]:min-h-8 max-sm:[&_button]:px-2.5 max-sm:[&_button]:text-xs max-sm:[&_a]:px-2 max-sm:[&_a]:text-xs"
      >
        <h1 className="mr-2 max-w-full truncate text-base font-semibold sm:max-w-xs">
          {ed.diagram.title}
        </h1>
        <Presence peers={live.snapshot.peers} />
        {!readOnly && (
          <>
            <Button variant="secondary" onClick={addNodeInView} disabled={locked}>
              Add node
            </Button>
            <Button
              variant="secondary"
              onClick={ed.groupSelected}
              disabled={locked || ed.selectedNodeIds.length === 0}
              title="Group the selected nodes"
            >
              Group
            </Button>
            <Button
              variant="secondary"
              onClick={ed.deleteSelection}
              disabled={locked || ed.selectedNodeIds.length + ed.selectedEdgeIds.length === 0}
            >
              Delete
            </Button>
            <Button
              variant="secondary"
              onClick={ed.undo}
              disabled={locked || !ed.canUndo}
              aria-keyshortcuts="Control+Z"
            >
              Undo
            </Button>
            <Button
              variant="secondary"
              onClick={ed.redo}
              disabled={locked || !ed.canRedo}
              aria-keyshortcuts="Control+Y"
            >
              Redo
            </Button>
            <Button variant="secondary" onClick={ed.layout} disabled={locked}>
              Auto-layout
            </Button>
          </>
        )}
        <Button variant="ghost" onClick={() => void fitView({ padding: 0.2, duration: 200 })}>
          Fit view
        </Button>
        <ExportMenu diagram={ed.diagram} diagramId={dto.id} />
        {!readOnly && (
          <Link
            to={`/diagrams/${dto.id}/transform`}
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            Convert
          </Link>
        )}
        <Link to={`/diagrams/${dto.id}/insights`} className={linkClass}>
          Docs & assistant
        </Link>
        <Link to={`/diagrams/${dto.id}/artefacts`} className={linkClass}>
          Requirements, tests & code
        </Link>
        <Link to={`/diagrams/${dto.id}/history`} className={linkClass}>
          History
        </Link>
        <ReviewBar dto={dto} role={user?.role} live={liveStatus === 'live'} />
        <Button
          variant="secondary"
          className="lg:hidden"
          aria-expanded={sheet}
          aria-controls="editor-side-panel"
          onClick={() => setSheet((s) => !s)}
        >
          {sheet ? 'Hide panel' : 'Panel'}
        </Button>
        <span
          role="status"
          aria-live="polite"
          className={`text-xs sm:ml-auto ${connectionBad ? 'text-red-600' : 'text-slate-500'}`}
        >
          {connectionText}
        </span>
      </div>
      {liveStatus === 'reconnecting' && (
        <div
          role="alert"
          className="border-b border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900"
        >
          The connection was lost. The diagram is read-only until it is back; nothing you did
          earlier is lost.
        </div>
      )}
      {liveStatus === 'ended' && (
        <div
          role="alert"
          className="flex items-center gap-3 border-b border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          The live session ended (you were signed out, your access changed or the diagram was
          deleted).
          <Button variant="danger" onClick={onReload}>
            Reload
          </Button>
        </div>
      )}
      {ed.saveState === 'conflict' && rest && (
        <div
          role="alert"
          className="flex items-center gap-3 border-b border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800"
        >
          {ed.saveDetail ?? 'This diagram was changed elsewhere.'} Your latest edits were not saved.
          <Button variant="danger" onClick={onReload}>
            Discard my edits and load the latest
          </Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div ref={wrapper} className="min-h-0 min-w-0 flex-1" aria-label="Diagram canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={ed.onNodesChange}
            onEdgesChange={ed.onEdgesChange}
            onNodeDragStop={ed.onNodeDragStop}
            onConnect={ed.onConnect}
            onDelete={({ nodes: ns, edges: es }) =>
              ed.deleteIds(
                ns.map((n) => n.id),
                es.map((x) => x.id),
              )
            }
            nodesDraggable={!locked}
            nodesConnectable={!locked}
            deleteKeyCode={locked ? null : ['Backspace', 'Delete']}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            selectionKeyCode="Shift"
            fitView
            minZoom={0.1}
            maxZoom={2.5}
            proOptions={{ hideAttribution: false }}
          >
            <Background gap={20} />
            <Controls />
            <MiniMap pannable zoomable ariaLabel="Diagram overview" className="hidden md:block" />
          </ReactFlow>
        </div>
        <aside
          id="editor-side-panel"
          aria-label="Side panel"
          className={`${sheet ? 'flex' : 'hidden'} h-[50%] w-full shrink-0 flex-col border-t border-slate-200 bg-white shadow-pop lg:flex lg:h-auto lg:w-80 lg:border-l lg:border-t-0 lg:shadow-none`}
        >
          <div role="tablist" aria-label="Side panel" className="flex border-b border-slate-200">
            {(
              [
                ['inspector', 'Inspector'],
                ['comments', 'Comments'],
                ['details', 'Details'],
                ...(user?.role === 'admin' ? [['share', 'Share'] as const] : []),
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`tab-${key}`}
                aria-selected={panel === key}
                aria-controls={`panel-${key}`}
                onClick={() => setPanel(key)}
                className={`min-h-10 flex-1 px-2 py-2 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 ${panel === key ? 'border-b-2 border-indigo-600 text-indigo-700' : 'text-slate-600 hover:bg-slate-50'}`}
              >
                {label}
              </button>
            ))}
          </div>
          <div
            role="tabpanel"
            id={`panel-${panel}`}
            aria-labelledby={`tab-${panel}`}
            className="min-h-0 flex-1 overflow-auto"
          >
            {panel === 'inspector' && (
              <Inspector
                diagram={ed.diagram}
                selectedNodeId={selectedNode}
                selectedEdgeId={
                  ed.selectedNodeIds.length === 0 && ed.selectedEdgeIds.length === 1
                    ? (ed.selectedEdgeIds[0] ?? null)
                    : null
                }
                selectedGroupId={ed.selectedGroupId}
                readOnly={locked}
                onChange={ed.apply}
                onDeleteSelection={ed.deleteSelection}
                onUngroup={ed.ungroup}
              />
            )}
            {panel === 'comments' && (
              <CommentsPanel
                diagramId={dto.id}
                selectedNodeId={selectedNode}
                nodeLabel={(nodeId) => ed.diagram.nodes.find((n) => n.id === nodeId)?.label}
                canComment={canWrite(user?.role)}
                canModerate={user?.role === 'admin'}
                onSelectNode={ed.selectNode}
              />
            )}
            {panel === 'details' && (
              <DetailsPanel
                diagramId={dto.id}
                title={ed.diagram.title}
                categoryId={dto.categoryId}
                editable={!locked}
                onRename={(title) => ed.apply((d) => ({ ...d, title }))}
              />
            )}
            {panel === 'share' && user?.role === 'admin' && (
              <SharePanel diagramId={dto.id} title={ed.diagram.title} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export function EditorPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const res = useResource(
    async () => (await api.get<{ diagram: DiagramDto }>(`/api/diagrams/${id}`)).diagram,
    `${id}`,
  );
  const dto = res.data;

  // Reload from scratch so the editor remounts with the latest server version.
  const onReload = () => {
    res.setData(null);
    res.reload();
  };

  if (res.error) {
    return (
      <div className="p-4">
        <ErrorText>{res.error}</ErrorText>
      </div>
    );
  }
  if (!dto) return <Spinner label="Loading diagram" />;

  return (
    <ReactFlowProvider>
      <EditorInner
        key={`${dto.id}:${dto.version}`}
        dto={dto}
        readOnly={!canWrite(user?.role)}
        onReload={onReload}
      />
    </ReactFlowProvider>
  );
}
