import { get } from '@vercel/global-config';
import { getAuthenticatedAdmin } from '../../lib/auth.js';
import type { TunnelLogEntry } from '../../lib/tunnel.js';

async function clearGlobalConfigLogs() {
  const edgeConfigId = process.env.EDGE_CONFIG_ID;
  const apiToken = process.env.RP_VERCEL_TOKEN;
  if (!edgeConfigId || !apiToken) {
    throw new Error('EDGE_CONFIG_ID or RP_VERCEL_TOKEN is not configured.');
  }

  const teamQuery = process.env.RP_VERCEL_TEAM_ID
    ? `?teamId=${encodeURIComponent(process.env.RP_VERCEL_TEAM_ID)}`
    : '';

  const res = await fetch(
    `https://api.vercel.com/v1/edge-config/${encodeURIComponent(edgeConfigId)}/items${teamQuery}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        items: [{ operation: 'upsert', key: 'tunnel_logs', value: [] }],
      }),
    }
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Failed to clear logs (${res.status}): ${detail}`);
  }
}

export async function GET(request: Request) {
  const session = getAuthenticatedAdmin(request);
  if (!session) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const logs = (await get<TunnelLogEntry[]>('tunnel_logs')) ?? [];
  return Response.json(
    { logs },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function DELETE(request: Request) {
  const session = getAuthenticatedAdmin(request);
  if (!session) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await clearGlobalConfigLogs();
    return Response.json({ ok: true, logs: [] }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to clear logs';
    return Response.json({ error: message }, { status: 502 });
  }
}
