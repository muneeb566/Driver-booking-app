export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export type Api = ReturnType<typeof createApi>;

/** Small fetch wrapper. All apps call the API on the same origin (/api), proxied in dev and by Caddy in prod. */
export function createApi(appName: 'customer' | 'driver' | 'admin') {
  const storageKey = `session:${appName}`;
  let token = localStorage.getItem(storageKey);
  const listeners = new Set<(token: string | null) => void>();

  function setToken(next: string | null) {
    token = next;
    if (next) localStorage.setItem(storageKey, next);
    else localStorage.removeItem(storageKey);
    listeners.forEach((l) => l(next));
  }

  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    let res: Response;
    try {
      res = await fetch(path, { method, headers, body: payload });
    } catch {
      throw new ApiError(0, 'You appear to be offline. Check your connection.');
    }
    const data = await res.json().catch(() => null);
    if (res.status === 401 && token) setToken(null);
    if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`);
    return data as T;
  }

  return {
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
    put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body),
    patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
    del: <T>(path: string) => request<T>('DELETE', path),
    /** Fetches a protected file (e.g. a driver document) as an object URL. */
    async blobUrl(path: string): Promise<string> {
      const res = await fetch(path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new ApiError(res.status, 'Could not load file');
      return URL.createObjectURL(await res.blob());
    },
    getToken: () => token,
    setToken,
    onTokenChange(fn: (token: string | null) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong';
}
