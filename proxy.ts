import { rewrite, next } from '@vercel/functions';
import { get } from '@vercel/global-config';
import { needsTier2Proxy, isSelfHost, type TunnelConfig } from './lib/tunnel.js';

export default async function proxy(request: Request) {
  try {
    const incoming = new URL(request.url);
    const { pathname, search } = incoming;

    // 1. Keep Admin UI, Admin APIs, and Tier 2 proxy handler on Vercel
    if (
      pathname === '/admin' ||
      pathname.startsWith('/admin/') ||
      pathname.startsWith('/api/rp-admin/') ||
      pathname === '/api/rp-proxy'
    ) {
      return next();
    }

    // 2. Sub-5ms lookup of active tunnel URL from Vercel Global Config
    const active = await get<TunnelConfig>('active_tunnel');
    if (!active?.url) {
      return new Response(
        'No active tunnel configured. Visit /admin to load a tunnel URL.',
        { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }
      );
    }

    let targetBase: URL;
    try {
      targetBase = new URL(active.url);
      if (targetBase.protocol !== 'https:' || isSelfHost(targetBase.hostname, incoming.hostname)) {
        throw new Error('Invalid target');
      }
    } catch {
      return new Response('Invalid active tunnel configuration.', { status: 502 });
    }

    // 3. Auto-route ngrok / localtunnel (or forced Tier 2) to streaming pass-through
    if (needsTier2Proxy(targetBase.hostname, active.forceTier2)) {
      const internalProxy = new URL('/api/rp-proxy', incoming.origin);
      internalProxy.searchParams.set('__rp_path', pathname + search);
      return rewrite(internalProxy);
    }

    // 4. Tier 1 Fast Path: Native CDN rewrite (zero compute buffering)
    const destination = new URL(pathname + search, targetBase);
    return rewrite(destination);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Routing middleware error';
    return new Response(`Proxy middleware error: ${message}`, { status: 500 });
  }
}
