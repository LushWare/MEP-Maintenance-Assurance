import 'server-only';
import { API_GATEWAY_URL } from './env';
import { getSession } from './session';

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; message: string; requestId: string | null; details?: unknown };

/**
 * Server-side call to the API gateway as the signed-in user. Never throws for HTTP errors, so a
 * failing service degrades one card, not the whole page.
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  const session = await getSession();
  if (!session) return { ok: false, status: 401, message: 'Not signed in', requestId: null };
  let res: Response;
  try {
    res = await fetch(`${API_GATEWAY_URL}${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
  } catch (e) {
    return { ok: false, status: 503, message: `API gateway unreachable (${(e as Error).message})`, requestId: null };
  }
  const requestId = res.headers.get('x-request-id');
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const b = body as { message?: unknown } | null;
    const message = Array.isArray(b?.message) ? b.message.join('; ') : typeof b?.message === 'string' ? b.message : res.statusText;
    return { ok: false, status: res.status, message, requestId, details: body };
  }
  return { ok: true, data: body as T };
}
