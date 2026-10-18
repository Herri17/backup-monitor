// Fetch helpers. The browser handles ETag/304 itself (Cache-Control: no-cache).

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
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
    // authentik session expired: the proxy redirects to the login page
    location.reload();
  }
  if (!res.ok) {
    let msg = `Fehler ${res.status}`;
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg;
    } catch {
      /* not JSON */
    }
    throw new HttpError(res.status, msg);
  }
  return (await res.json()) as T;
}
