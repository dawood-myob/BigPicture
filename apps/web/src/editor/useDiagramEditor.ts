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

export interface Selection {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
}
const EMPTY: Selection = { nodes: new Set(), edges: new Set() };
const GROUP_PREFIX = 'group:';

export function useDiagramEditor(dto: DiagramDto, readOnly: boolean) {
  const [hist, setHist] = useState<History<Diagram>>(() => createHistory(dto.model));
  const [selection, setSelection] = useState<Selection>(EMPTY);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveDetail, setSaveDetail] = useState<string | undefined>();
  const saver = useRef<Autosaver<Diagram> | null>(null);
  const dragging = useRef(false);
  const initial = useRef(dto.model);
  const diagram = hist.present;

  useEffect(() => {
    if (readOnly) return;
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
  }, [dto.id, dto.version, readOnly]);

  useEffect(() => {
    if (readOnly || diagram === initial.current) return;
    saver.current?.schedule(diagram);
  }, [diagram, readOnly]);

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
      if (readOnly) return;
      setHist((h) => commit(h, fn(h.present), key ? { key } : {}));
    },
    [readOnly],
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
      if (readOnly) return;
      const moves = changes.filter(
        (c): c is Extract<NodeChange, { type: 'position' }> =>
          c.type === 'position' && !!c.position && !c.id.startsWith(GROUP_PREFIX),
      );
      if (moves.length === 0) return;
      setHist((h) => {
        let next = h;
        const isDrag = moves.some((m) => m.dragging);
        if (isDrag && !dragging.current) {
          dragging.current = true;
          next = checkpoint(next);
        }
        const byId = new Map(moves.map((m) => [m.id, m.position as { x: number; y: number }]));
        let changed = false;
        const nodes = next.present.nodes.map((n) => {
          const pos = byId.get(n.id);
          if (!pos || (pos.x === n.position.x && pos.y === n.position.y)) return n;
          changed = true;
          return { ...n, position: { x: Math.round(pos.x), y: Math.round(pos.y) } };
        });
        if (!changed) return next;
        const updated = { ...next.present, nodes };
        return isDrag ? replace(next, updated) : commit(next, updated, { key: 'move' });
      });
    },
    [readOnly],
  );

  const onNodeDragStop = useCallback(() => {
    dragging.current = false;
  }, []);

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
  const doUndo = useCallback(() => setHist((h) => undo(h)), []);
  const doRedo = useCallback(() => setHist((h) => redo(h)), []);

  /** Replaces the whole diagram (e.g. after reloading the latest server version). */
  const reset = useCallback((model: Diagram) => {
    initial.current = model;
    setHist(createHistory(model));
    setSelection(EMPTY);
  }, []);

  return {
    diagram,
    selection,
    selectedNodeIds,
    selectedEdgeIds,
    selectedGroupId,
    saveState,
    saveDetail,
    canUndo: canUndo(hist),
    canRedo: canRedo(hist),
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
