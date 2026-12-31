import { get } from '@vercel/global-config';
import { isSelfHost, type TunnelConfig } from '../lib/tunnel.js';

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
]);

async function handleProxy(request: Request): Promise<Response> {
  try {
    const active = await get<TunnelConfig>('active_tunnel');
    if (!active?.url) {
      return new Response('No active tunnel configured.', { status: 503 });
    }

    const incoming = new URL(request.url);
    const forwardedPath = incoming.searchParams.get('__rp_path') || '/';

    let targetUrl: URL;
    try {
      targetUrl = new URL(forwardedPath, active.url);
      if (targetUrl.protocol !== 'https:' || isSelfHost(targetUrl.hostname, incoming.hostname)) {
        throw new Error('Invalid target');
      }
    } catch {
      return new Response('Invalid active tunnel configuration.', { status: 502 });
    }

    const forwardHeaders = new Headers();
    request.headers.forEach((value, key) => {
      if (!HOP_BY_HOP.has(key.toLowerCase())) {
        forwardHeaders.set(key, value);
      }
    });

    if (targetUrl.hostname.includes('ngrok')) {
      forwardHeaders.set('ngrok-skip-browser-warning', '1');
    }
    if (targetUrl.hostname.endsWith('.loca.lt')) {
      forwardHeaders.set('bypass-tunnel-reminder', 'true');
    }

    const hasBody = !['GET', 'HEAD'].includes(request.method.toUpperCase());
    const upstream = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: forwardHeaders,
      body: hasBody ? request.body : undefined,
      redirect: 'manual',
      ...(hasBody ? { duplex: 'half' } : {}),
    } as RequestInit);

    const responseHeaders = new Headers();
    upstream.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (!HOP_BY_HOP.has(lower) && lower !== 'content-encoding' && lower !== 'content-length') {
        responseHeaders.append(key, value);
      }
    });

    const location = upstream.headers.get('location');
    if (location && location.startsWith(targetUrl.origin)) {
      responseHeaders.set('location', location.replace(targetUrl.origin, incoming.origin));
    }

    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Proxy error';
    return new Response(`Proxy error: ${message}`, { status: 502 });
  }
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PUT = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
export const OPTIONS = handleProxy;
export const HEAD = handleProxy;
