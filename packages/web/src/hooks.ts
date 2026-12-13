import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { errorMessage, type Api } from './api';

/** Session token for this app, kept in sync with the API client. */
export function useToken(api: Api) {
  const [token, setToken] = useState(api.getToken());
  useEffect(() => {
    const off = api.onTokenChange(setToken);
    return () => {
      off();
    };
  }, [api]);
  return token;
}

/**
 * Subscribes to server push events. Events only say "something changed";
 * the handler should refetch over HTTP.
 */
export function useLiveEvents(token: string | null, events: string[], onEvent: (event: string, data: any) => void) {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const key = events.join(',');
  useEffect(() => {
    if (!token) return;
    const socket = io({ path: '/socket.io', auth: { token }, transports: ['websocket', 'polling'] });
    for (const e of key.split(',')) socket.on(e, (data) => handler.current(e, data));
    // After a reconnect we may have missed events, so treat it as a change too.
    socket.io.on('reconnect', () => handler.current('reconnect', null));
    return () => {
      socket.disconnect();
    };
  }, [token, key]);
}

/** Loads data, reloads on demand, and optionally polls as a fallback to live events. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[], pollMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    reload();
    if (!pollMs) return;
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') reload();
    }, pollMs);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload, setData };
}

/** Wraps an async action with busy/error state for buttons and forms. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(errorMessage(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}

/** Re-renders every `ms` so elapsed timers stay current. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function getPosition(): Promise<{ lat: number; lng: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location is not available on this device'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) =>
        reject(
          new Error(e.code === e.PERMISSION_DENIED ? 'Please allow location access in your browser settings' : 'Could not get your location'),
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}
