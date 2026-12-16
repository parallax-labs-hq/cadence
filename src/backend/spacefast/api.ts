// Spacefast build only: talks to the Cadence server routes on the same Space.
// Values cross the wire as JSON; Timestamps travel as {"__ts": millis} and a
// serverTimestamp() placeholder as {"__sv": "ts"}.

export class BackendError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'FirebaseError';
  }
}

const CODE_BY_STATUS: Record<number, string> = {
  400: 'invalid-argument',
  401: 'unauthenticated',
  403: 'permission-denied',
  404: 'not-found',
  409: 'aborted',
  429: 'resource-exhausted',
};

let writeListeners: Array<() => void> = [];

/** Lets the snapshot hub poll right after a local write. */
export function onLocalWrite(fn: () => void): () => void {
  writeListeners.push(fn);
  return () => {
    writeListeners = writeListeners.filter((f) => f !== fn);
  };
}

export function notifyLocalWrite(): void {
  writeListeners.forEach((fn) => fn());
}

export async function call<T>(route: string, op: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${route}?op=${encodeURIComponent(op)}`, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    throw new BackendError('unavailable', 'the client is offline: ' + String(err));
  }
  const text = await res.text();
  let data: { error?: string; code?: string } & Record<string, unknown> = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new BackendError('internal', `Server sent a page instead of data (${res.status}).`);
  }
  if (!res.ok) {
    const code = data.code || CODE_BY_STATUS[res.status] || 'internal';
    throw new BackendError(code, data.error || `Request failed (${res.status}).`);
  }
  return data as T;
}
