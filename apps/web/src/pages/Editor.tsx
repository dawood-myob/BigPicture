import { useRef } from 'react';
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
import { ExportMenu } from '../editor/ExportMenu';
import { Inspector } from '../editor/Inspector';
import { nodeTypes } from '../editor/nodes';
import { useDiagramEditor } from '../editor/useDiagramEditor';

const SAVE_LABEL = {
  saved: 'All changes saved',
  dirty: 'Unsaved changes…',
  saving: 'Saving…',
  error: 'Save failed – retrying',
  conflict: 'Conflict',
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
  const ed = useDiagramEditor(dto, readOnly);
  const { screenToFlowPosition, fitView } = useReactFlow();
  const wrapper = useRef<HTMLDivElement>(null);
  const { nodes, edges } = diagramToFlow(ed.diagram, ed.selection);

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
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2"
      >
        <h1 className="mr-2 max-w-xs truncate text-base font-semibold">{ed.diagram.title}</h1>
        {!readOnly && (
          <>
            <Button variant="secondary" onClick={addNodeInView}>
              Add node
            </Button>
            <Button
              variant="secondary"
              onClick={ed.groupSelected}
              disabled={ed.selectedNodeIds.length === 0}
              title="Group the selected nodes"
            >
              Group
            </Button>
            <Button
              variant="secondary"
              onClick={ed.deleteSelection}
              disabled={ed.selectedNodeIds.length + ed.selectedEdgeIds.length === 0}
            >
              Delete
            </Button>
            <Button
              variant="secondary"
              onClick={ed.undo}
              disabled={!ed.canUndo}
              aria-keyshortcuts="Control+Z"
            >
              Undo
            </Button>
            <Button
              variant="secondary"
              onClick={ed.redo}
              disabled={!ed.canRedo}
              aria-keyshortcuts="Control+Y"
            >
              Redo
            </Button>
            <Button variant="secondary" onClick={ed.layout}>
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
            className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            Convert
          </Link>
        )}
        <Link
          to={`/diagrams/${dto.id}/insights`}
          className="rounded-md px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          Docs & assistant
        </Link>
        <span
          role="status"
          aria-live="polite"
          className={`ml-auto text-xs ${ed.saveState === 'error' || ed.saveState === 'conflict' ? 'text-red-600' : 'text-slate-500'}`}
        >
          {readOnly ? 'Read only' : SAVE_LABEL[ed.saveState]}
        </span>
      </div>
      {ed.saveState === 'conflict' && (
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
      <div className="flex min-h-0 flex-1">
        <div ref={wrapper} className="min-w-0 flex-1" aria-label="Diagram canvas">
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
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            deleteKeyCode={readOnly ? null : ['Backspace', 'Delete']}
            multiSelectionKeyCode={['Shift', 'Meta', 'Control']}
            selectionKeyCode="Shift"
            fitView
            minZoom={0.1}
            maxZoom={2.5}
            proOptions={{ hideAttribution: false }}
          >
            <Background gap={20} />
            <Controls />
            <MiniMap pannable zoomable ariaLabel="Diagram overview" />
          </ReactFlow>
        </div>
        <Inspector
          diagram={ed.diagram}
          selectedNodeId={ed.selectedNodeIds.length === 1 ? (ed.selectedNodeIds[0] ?? null) : null}
          selectedEdgeId={
            ed.selectedNodeIds.length === 0 && ed.selectedEdgeIds.length === 1
              ? (ed.selectedEdgeIds[0] ?? null)
              : null
          }
          selectedGroupId={ed.selectedGroupId}
          readOnly={readOnly}
          onChange={ed.apply}
          onDeleteSelection={ed.deleteSelection}
          onUngroup={ed.ungroup}
        />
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
