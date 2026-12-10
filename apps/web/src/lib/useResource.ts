import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { errorMessage } from './api';

export interface Resource<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
  setData: Dispatch<SetStateAction<T | null>>;
  setError: (message: string) => void;
}

/** Loads data when `key` changes (and on reload). State is only set from the promise callbacks. */
export function useResource<T>(fetcher: () => Promise<T>, key: string): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetcher().then(
      (value) => {
        if (cancelled) return;
        setData(value);
        setError('');
      },
      (e: unknown) => {
        if (!cancelled) setError(errorMessage(e));
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` identifies the request; the fetcher closure is recreated every render
  }, [key, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading: data === null && !error, reload, setData, setError };
}
