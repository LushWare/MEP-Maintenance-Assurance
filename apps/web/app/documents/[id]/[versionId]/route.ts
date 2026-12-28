import { API_GATEWAY_URL } from '@/lib/env';
import { getSession } from '@/lib/session';

/**
 * Engineering document files for the signed-in user, fetched from the gateway with the user's
 * access token (the browser never holds a service token). Files are served as attachments.
 */
export async function GET(_req: Request, ctx: RouteContext<'/documents/[id]/[versionId]'>) {
  const { id, versionId } = await ctx.params;
  const session = await getSession();
  if (!session) return new Response('Not signed in', { status: 401 });
  const res = await fetch(`${API_GATEWAY_URL}/api/asset/v1/documents/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/content`, {
    headers: { authorization: `Bearer ${session.accessToken}` },
    cache: 'no-store',
  });
  if (!res.ok) return new Response(res.status === 404 ? 'Document not found' : 'Could not load document', { status: res.status });
  const headers = new Headers();
  for (const h of ['content-type', 'content-disposition', 'content-length', 'x-document-sha256']) {
    const v = res.headers.get(h);
    if (v) headers.set(h, v);
  }
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
  headers.set('cache-control', 'private, max-age=300');
  return new Response(res.body, { status: 200, headers });
}
