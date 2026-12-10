import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { LiveSession, websocketTransport, type LiveSnapshot } from '../lib/live';

export interface LiveHandle {
  session: LiveSession;
  snapshot: LiveSnapshot;
}

/** Opens (and closes) the real-time editing session for one diagram. */
export function useLiveSession(diagramId: string, userName: string, canWrite: boolean): LiveHandle {
  const session = useMemo(
    () => new LiveSession({ userName, canWrite, factory: websocketTransport(diagramId) }),
    [diagramId, userName, canWrite],
  );
  useEffect(() => {
    session.start();
    return () => session.destroy();
  }, [session]);
  const snapshot = useSyncExternalStore(
    session.subscribe,
    session.getSnapshot,
    session.getSnapshot,
  );
  return { session, snapshot };
}
