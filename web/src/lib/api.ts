// Fetch helpers. The browser handles ETag/304 itself (Cache-Control: no-cache).

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Called on 401: the session expired or local login was switched off. */
let unauthorized: () => void = () => {};
export function onUnauthorized(fn: () => void): void {
  unauthorized = fn;
}

async function errorOf(res: Response): Promise<HttpError> {
  let msg = `Fehler ${res.status}`;
  try {
    msg = ((await res.json()) as { error?: string }).error ?? msg;
  } catch {
    /* not JSON */
  }
  return new HttpError(res.status, msg);
}

export async function sendJson<T>(method: 'POST' | 'PUT', path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
  } catch {
    throw new HttpError(0, 'Keine Verbindung zum PBS Monitor.');
  }
  if (!res.ok) throw await errorOf(res);
  return (await res.json()) as T;
}

export async function getJson<T>(path: string, params?: Record<string, string | number | undefined>): Promise<T> {
  const url = new URL(path, location.origin);
  for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
  } catch {
    throw new HttpError(0, 'Keine Verbindung zum PBS Monitor.');
  }
  if (res.redirected && !res.url.startsWith(location.origin)) {
    // session of a login proxy expired: it redirects to its login page
    location.reload();
  }
  if (res.status === 401) unauthorized();
  if (!res.ok) throw await errorOf(res);
  return (await res.json()) as T;
}
