// Same-origin doorgeefluik naar de objectopslag (alleen lokaal, in CI en zonder ingress-routering van
// `/storage/`). De ondertekende URL's die de API uitgeeft zijn gemaakt voor één publieke host
// (`S3_PUBLIC_BASE`); een tenantsubdomein is een andere oorsprong. Dit pad stuurt de bytes door en laat de
// opslag de vaste publieke host zien via `X-Forwarded-Host`, zodat de handtekening klopt. Het bevat geen
// autorisatie: zonder geldige handtekening weigert de opslag het verzoek.
// In productie routeert de ingress `/storage/` op elke tenanthost met dezelfde vaste `X-Forwarded-Host`.

export const dynamic = 'force-dynamic';

const STRIP = new Set([
  'content-length',
  'host',
  'connection',
  'cookie',
  'origin',
  'referer',
  'transfer-encoding',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port',
]);

async function forward(request: Request): Promise<Response> {
  const storage = (process.env.S3_ENDPOINT ?? 'http://127.0.0.1:8333').replace(/\/$/u, '');
  const publicBase = process.env.S3_PUBLIC_BASE;
  const incoming = new URL(request.url);
  // Het pad blijft byte voor byte gelijk (de handtekening dekt het); alleen het voorvoegsel `/storage` vervalt.
  const rest = incoming.pathname.slice('/storage'.length);
  const target = `${storage}${rest}${incoming.search}`;
  // Nooit een andere bestemming dan de opslag zelf (geen userinfo- of hosttruc via het pad).
  if (!rest.startsWith('/') || new URL(target).origin !== new URL(storage).origin) {
    return new Response(null, { status: 400 });
  }

  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!STRIP.has(name.toLowerCase())) headers.set(name, value);
  }
  if (publicBase && /^https?:\/\//iu.test(publicBase)) {
    const base = new URL(publicBase);
    headers.set('x-forwarded-host', base.host);
    headers.set('x-forwarded-proto', base.protocol.replace(':', ''));
  }

  // De opslag wil een Content-Length: de body wordt dus eerst gelezen (documenten zijn klein, max. 10 MiB).
  const body = request.method === 'PUT' ? await request.arrayBuffer() : undefined;
  const upstream = await fetch(target, {
    method: request.method,
    headers,
    ...(body ? { body } : {}),
    redirect: 'manual',
  });

  const out = new Headers();
  for (const name of ['content-type', 'content-length', 'etag', 'content-disposition']) {
    const value = upstream.headers.get(name);
    if (value) out.set(name, value);
  }
  out.set('Cache-Control', 'no-store');
  out.set('X-Content-Type-Options', 'nosniff');
  return new Response(request.method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

export { forward as GET, forward as PUT, forward as HEAD };
