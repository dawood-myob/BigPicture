import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EdgeChange, EdgeChangeset, NodeChange, NodeChangeset } from '@xyflow/react';
import {
  addEdge,
  addNode,
  autoLayout,
  groupNodes,
  newId,
  removeEdge,
  removeGroup,
  removeNode,
  type Diagram,
} from '@bigpicture/diagram-model';
import { api } from '../lib/api';
import { Autosaver, type SaveState } from '../lib/autosave';
import {
  canRedo,
  canUndo,
  checkpoint,
  commit,
  createHistory,
  redo,
  replace,
  undo,
  type History,
} from '../lib/history';
import type { DiagramDto } from '../lib/types';
import type { LiveHandle } from './useLiveSession';

export interface Selection {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}
const EMPTY: Selection = { nodes: new Set(), edges: new Set() };
const GROUP_PREFIX = 'group:';

/**
 * Two modes. While the live session works, the shared document is the only source of truth and
 * the server stores it. If the live connection cannot be established at all, the editor falls
 * back to classic autosave through the REST API.
 */
export function useDiagramEditor(dto: DiagramDto, readOnly: boolean, live: LiveHandle) {
  const [hist, setHist] = useState<History<Diagram>>(() => createHistory(dto.model));
  const [selection, setSelection] = useState<Selection>(EMPTY);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveDetail, setSaveDetail] = useState<string | undefined>();
  const saver = useRef<Autosaver<Diagram> | null>(null);
  const dragging = useRef(false);
  const initial = useRef(dto.model);
  const { session, snapshot } = live;
  const restMode = snapshot.status === 'unavailable';
  const diagram = restMode ? hist.present : (snapshot.diagram ?? dto.model);
  // Editing is allowed once the person is connected (live) or the fallback is active.
  const canEdit = !readOnly && (restMode || snapshot.status === 'live');
  const rest = restMode && !readOnly;

  useEffect(() => {
    if (!rest) return;
    const s = new Autosaver<Diagram>({
      version: dto.version,
      save: async (model, base) =>
        (
          await api.put<{ diagram: DiagramDto }>(`/api/diagrams/${dto.id}`, {
            model,
            baseVersion: base,
          })
        ).diagram.version,
      onState: (state, detail) => {
        setSaveState(state);
        setSaveDetail(detail);
      },
    });
    saver.current = s;
    return () => {
      void s.flush().finally(() => s.dispose());
      saver.current = null;
    };
  }, [dto.id, dto.version, rest]);

  useEffect(() => {
    if (!rest || diagram === initial.current) return;
    saver.current?.schedule(diagram);
  }, [diagram, rest]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (saveState === 'dirty' || saveState === 'saving' || saveState === 'error')
        e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [saveState]);

  const apply = useCallback(
    (fn: (d: Diagram) => Diagram, key?: string) => {
      if (!canEdit) return;
      if (!restMode) return void session.write(fn);
      setHist((h) => commit(h, fn(h.present), key ? { key } : {}));
    },
    [canEdit, restMode, session],
  );

  const onNodesChange = useCallback(
    (changeset: NodeChangeset) => {
      const changes: NodeChange[] = changeset.toArray();
      const selects = changes.filter(
        (c): c is Extract<NodeChange, { type: 'select' }> => c.type === 'select',
      );
      if (selects.length > 0) {
        setSelection((s) => {
          const nodes = new Set(s.nodes);
          for (const c of selects) {
            if (c.selected) nodes.add(c.id);
            else nodes.delete(c.id);
          }
          return { nodes, edges: s.edges };
        });
      }
      if (!canEdit) return;
      const moves = changes.filter(
        (c): c is Extract<NodeChange, { type: 'position' }> =>
          c.type === 'position' && !!c.position && !c.id.startsWith(GROUP_PREFIX),
      );
      if (moves.length === 0) return;
      const byId = new Map(moves.map((m) => [m.id, m.position as { x: number; y: number }]));
      const isDrag = moves.some((m) => m.dragging);
      const moved = (d: Diagram): Diagram => {
        let changed = false;
        const nodes = d.nodes.map((n) => {
          const pos = byId.get(n.id);
          if (!pos || (pos.x === n.position.x && pos.y === n.position.y)) return n;
          changed = true;
          return { ...n, position: { x: Math.round(pos.x), y: Math.round(pos.y) } };
        });
        return changed ? { ...d, nodes } : d;
      };
      if (!restMode) {
        // A whole drag is one undo step.
        if (isDrag && !dragging.current) {
          dragging.current = true;
          session.stopCapturing();
        }
        session.write(moved);
        return;
      }
      setHist((h) => {
        let next = h;
        if (isDrag && !dragging.current) {
          dragging.current = true;
          next = checkpoint(next);
        }
        const updated = moved(next.present);
        if (updated === next.present) return next;
        return isDrag ? replace(next, updated) : commit(next, updated, { key: 'move' });
      });
    },
    [canEdit, restMode, session],
  );

  const onNodeDragStop = useCallback(() => {
    dragging.current = false;
    session.stopCapturing();
  }, [session]);

  const onEdgesChange = useCallback((changeset: EdgeChangeset) => {
    const changes: EdgeChange[] = changeset.toArray();
    const selects = changes.filter(
      (c): c is Extract<EdgeChange, { type: 'select' }> => c.type === 'select',
    );
    if (selects.length === 0) return;
    setSelection((s) => {
      const edges = new Set(s.edges);
      for (const c of selects) {
        if (c.selected) edges.add(c.id);
        else edges.delete(c.id);
      }
      return { nodes: s.nodes, edges };
    });
  }, []);

  const onConnect = useCallback(
    (c: { source: string | null; target: string | null }) => {
      if (!c.source || !c.target || c.source === c.target) return;
      const { source, target } = c;
      apply((d) =>
        d.edges.some((e) => e.source === source && e.target === target)
          ? d
          : addEdge(d, { source, target }),
      );
    },
    [apply],
  );

  const selectedGroupId = useMemo(() => {
    const g = [...selection.nodes].find((id) => id.startsWith(GROUP_PREFIX));
    return g ? g.slice(GROUP_PREFIX.length) : null;
  }, [selection]);
  const selectedNodeIds = useMemo(
    () => [...selection.nodes].filter((id) => !id.startsWith(GROUP_PREFIX)),
    [selection],
  );
  const selectedEdgeIds = useMemo(() => [...selection.edges], [selection]);

  const deleteIds = useCallback(
    (nodeIds: string[], edgeIds: string[]) => {
      apply((d) => {
        let next = d;
        for (const id of edgeIds) next = removeEdge(next, id);
        for (const id of nodeIds) next = removeNode(next, id);
        return next;
      });
      setSelection(EMPTY);
    },
    [apply],
  );

  const deleteSelection = useCallback(
    () => deleteIds(selectedNodeIds, selectedEdgeIds),
    [deleteIds, selectedNodeIds, selectedEdgeIds],
  );

  const addNodeAt = useCallback(
    (position: { x: number; y: number }) => {
      const id = newId('n');
      apply((d) =>
        addNode(d, {
          id,
          label: 'New node',
          type: 'process',
          position: { x: Math.round(position.x), y: Math.round(position.y) },
        }),
      );
      setSelection({ nodes: new Set([id]), edges: new Set() });
    },
    [apply],
  );

  const groupSelected = useCallback(() => {
    if (selectedNodeIds.length === 0) return;
    let groupId = '';
    apply((d) => {
      const res = groupNodes(d, selectedNodeIds, 'Group');
      groupId = res.groupId;
      return res.diagram;
    });
    setSelection({
      nodes: new Set(groupId ? [`${GROUP_PREFIX}${groupId}`] : []),
      edges: new Set(),
    });
  }, [apply, selectedNodeIds]);

  const ungroup = useCallback(
    (groupId: string) => {
      apply((d) => removeGroup(d, groupId));
      setSelection(EMPTY);
    },
    [apply],
  );

  const layout = useCallback(() => apply((d) => autoLayout(d)), [apply]);
  const doUndo = useCallback(() => {
    if (restMode) setHist((h) => undo(h));
    else session.undo();
  }, [restMode, session]);
  const doRedo = useCallback(() => {
    if (restMode) setHist((h) => redo(h));
    else session.redo();
  }, [restMode, session]);

  /** Replaces the whole diagram (e.g. after reloading the latest server version). */
  const reset = useCallback((model: Diagram) => {
    initial.current = model;
    setHist(createHistory(model));
    setSelection(EMPTY);
  }, []);

  const selectNode = useCallback(
    (id: string) => setSelection({ nodes: new Set([id]), edges: new Set() }),
    [],
  );

  return {
    diagram,
    selection,
    selectNode,
    selectedNodeIds,
    selectedEdgeIds,
    selectedGroupId,
    saveState,
    saveDetail,
    canEdit,
    canUndo: restMode ? canUndo(hist) : snapshot.canUndo,
    canRedo: restMode ? canRedo(hist) : snapshot.canRedo,
    apply,
    onNodesChange,
    onEdgesChange,
    onNodeDragStop,
    onConnect,
    deleteIds,
    deleteSelection,
    addNodeAt,
    groupSelected,
    ungroup,
    layout,
    undo: doUndo,
    redo: doRedo,
    reset,
    flush: () => saver.current?.flush() ?? Promise.resolve(),
  };
}
