export class ApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, string[]>;

  constructor(
    status: number,
    message: string,
    code?: string,
    details?: Record<string, string[]>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface CacheEntry {
  data: unknown;
  expiresAt: number;
}

const getCache = new Map<string, CacheEntry>();
const inFlightGets = new Map<string, Promise<unknown>>();

export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    getCache.clear();
    return;
  }
  for (const key of getCache.keys()) {
    if (key.startsWith(prefix)) {
      getCache.delete(key);
    }
  }
}

async function executeFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...options,
      method,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new ApiError(
      0,
      'Unable to reach the SIRI ENTERPRISES server. Check your internet or local server connection and try again.',
      'NETWORK_ERROR'
    );
  }

  let payload: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json();
  } else {
    payload = await response.text();
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      typeof window !== 'undefined' &&
      !url.startsWith('/api/auth/login') &&
      !url.startsWith('/api/auth/status') &&
      !url.startsWith('/api/auth/setup') &&
      !url.startsWith('/api/auth/recover-with-key')
    ) {
      getCache.clear();
      window.dispatchEvent(new CustomEvent('siri:unauthorized'));
    }

    const errObj = (payload && typeof payload === 'object' ? payload : {}) as {
      error?: string;
      code?: string;
      details?: Record<string, string[]>;
    };
    throw new ApiError(
      response.status,
      errObj.error || `Request failed with status ${response.status}`,
      errObj.code,
      errObj.details
    );
  }

  // Automatically invalidate cached GET data whenever any mutation succeeds
  if (method !== 'GET') {
    getCache.clear();
    if (typeof window !== 'undefined' && !url.startsWith('/api/runtime')) {
      window.dispatchEvent(new CustomEvent('siri:mutation'));
    }
  }

  return payload as T;
}

export async function apiRequest<T>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  // Deduplicate simultaneous identical GET requests (prevents StrictMode / multi-widget duplicate calls)
  if (method === 'GET' && !options.signal) {
    const existing = inFlightGets.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = executeFetch<T>(url, options).finally(() => {
      inFlightGets.delete(url);
    });
    inFlightGets.set(url, promise);
    return promise;
  }

  return executeFetch<T>(url, options);
}

export const api = {
  get: <T>(url: string) => apiRequest<T>(url, { method: 'GET' }),
  getCached: async <T>(url: string, ttlMs = 15_000): Promise<T> => {
    const hit = getCache.get(url);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.data as T;
    }
    const data = await apiRequest<T>(url, { method: 'GET' });
    getCache.set(url, { data, expiresAt: Date.now() + ttlMs });
    return data;
  },
  invalidateCache: invalidateApiCache,
  post: <T>(url: string, body?: unknown) =>
    apiRequest<T>(url, {
      method: 'POST',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  put: <T>(url: string, body?: unknown) =>
    apiRequest<T>(url, {
      method: 'PUT',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  patch: <T>(url: string, body?: unknown) =>
    apiRequest<T>(url, {
      method: 'PATCH',
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
  delete: <T>(url: string) => apiRequest<T>(url, { method: 'DELETE' }),
};
