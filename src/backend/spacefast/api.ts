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

// The Space rate-limits bursts (opening a board starts a dozen listeners at
// once), so requests go through a small queue and a 429 is retried after a
// short wait instead of reaching the app as an error.
const MAX_IN_FLIGHT = 6;
const MAX_TRIES = 6;
const READ_OPS = new Set(['get', 'list', 'batch', 'changes', 'session']);
let inFlight = 0;
const waiting: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else inFlight--;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(res: Response | null, attempt: number): number {
  const after = res ? Number(res.headers.get('retry-after')) : NaN;
  if (after > 0 && after < 30) return after * 1000;
  return Math.min(4000, 250 * 2 ** attempt) + Math.floor(Math.random() * 200);
}

export async function call<T>(route: string, op: string, body?: unknown): Promise<T> {
  // Reads are safe to repeat after a gateway error; writes only after a 429,
  // which means the request never ran.
  const retryable = (status: number) => status === 429 || (READ_OPS.has(op) && (status === 502 || status === 503 || status === 504));
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    let text = '';
    await acquire();
    try {
      res = await fetch(`/api/${route}?op=${encodeURIComponent(op)}`, {
        method: body === undefined ? 'GET' : 'POST',
        credentials: 'same-origin',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      text = await res.text();
    } catch (err) {
      if (READ_OPS.has(op) && attempt < MAX_TRIES - 1) {
        res = null;
      } else {
        throw new BackendError('unavailable', 'the client is offline: ' + String(err));
      }
    } finally {
      release();
    }
    if ((!res || retryable(res.status)) && attempt < MAX_TRIES - 1) {
      await sleep(retryDelay(res, attempt));
      continue;
    }
    if (!res) throw new BackendError('unavailable', 'the client is offline');
    let data: { error?: string; code?: string } & Record<string, unknown> = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new BackendError(CODE_BY_STATUS[res.status] || 'internal', `Server sent a page instead of data (${res.status}).`);
    }
    if (!res.ok) {
      const code = data.code || CODE_BY_STATUS[res.status] || 'internal';
      throw new BackendError(code, data.error || `Request failed (${res.status}).`);
    }
    return data as T;
  }
}
