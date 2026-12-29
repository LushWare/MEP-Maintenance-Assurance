import { API_GATEWAY_URL } from '@/lib/env';
import { getSession } from '@/lib/session';

/**
 * Issued verification reports for the signed-in user: the exact stored bytes, which the
 * assurance service re-hashes on every read. Served as a JSON attachment.
 */
export async function GET(_req: Request, ctx: RouteContext<'/reports/[id]'>) {
  const { id } = await ctx.params;
  const session = await getSession();
  if (!session) return new Response('Not signed in', { status: 401 });
  const res = await fetch(`${API_GATEWAY_URL}/api/assurance/v1/reports/${encodeURIComponent(id)}/content`, {
    headers: { authorization: `Bearer ${session.accessToken}` },
    cache: 'no-store',
  });
  if (!res.ok) return new Response(res.status === 404 ? 'Report not found or failed its hash check' : 'Could not load report', { status: res.status });
  const headers = new Headers();
  for (const h of ['content-type', 'content-disposition', 'x-report-sha256']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('x-content-type-options', 'nosniff');
  headers.set('cache-control', 'private, no-store');
  return new Response(res.body, { status: 200, headers });
}
