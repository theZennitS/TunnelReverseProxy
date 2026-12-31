import { get } from '@vercel/global-config';
import { getAuthenticatedAdmin } from '../../lib/auth.js';
import {
  needsTier2Proxy,
  validateTunnelUrl,
  type TunnelConfig,
  type TunnelLogEntry,
} from '../../lib/tunnel.js';

const MAX_LOGS = 25;

async function buildNextLogs(entry: Omit<TunnelLogEntry, 'id' | 'timestamp'>): Promise<TunnelLogEntry[]> {
  const existing = (await get<TunnelLogEntry[]>('tunnel_logs')) ?? [];
  const nextEntry: TunnelLogEntry = {
    ...entry,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
  };
  return [nextEntry, ...existing].slice(0, MAX_LOGS);
}

async function updateGlobalConfig(items: Array<Record<string, unknown>>) {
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
      body: JSON.stringify({ items }),
    }
  );

  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Vercel Global Config update failed (${res.status}): ${detail}`);
  }
}

async function probeTunnel(origin: string): Promise<{
  reachable: boolean;
  status?: number;
  latencyMs: number;
  error?: string;
}> {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const res = await fetch(origin, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'ngrok-skip-browser-warning': '1',
        'bypass-tunnel-reminder': 'true',
      },
    });
    return {
      reachable: true,
      status: res.status,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      reachable: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : 'Probe failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function GET(request: Request) {
  const session = getAuthenticatedAdmin(request);
  if (!session) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const active = (await get<TunnelConfig>('active_tunnel')) ?? null;
  let tier: 'tier1' | 'tier2' | null = null;
  if (active?.url) {
    try {
      const host = new URL(active.url).hostname;
      tier = needsTier2Proxy(host, active.forceTier2) ? 'tier2' : 'tier1';
    } catch {
      tier = null;
    }
  }

  return Response.json(
    { active, tier },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: Request) {
  const session = getAuthenticatedAdmin(request);
  if (!session) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: { url?: unknown; allowCustomHost?: unknown; forceTier2?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const rawUrl = typeof body.url === 'string' ? body.url : '';
  const allowCustomHost = body.allowCustomHost !== false; // Default true so any HTTPS tunnel URL can be loaded
  const forceTier2 = body.forceTier2 === true;
  const incomingHost = new URL(request.url).hostname;

  const validated = validateTunnelUrl(rawUrl, allowCustomHost, incomingHost);
  if (!validated.ok) {
    return Response.json({ error: validated.error }, { status: 400 });
  }

  const probe = await probeTunnel(validated.origin);
  const tier = validated.needsTier2 || forceTier2 ? 'tier2' : 'tier1';

  const configValue: TunnelConfig = {
    url: validated.origin,
    provider: validated.provider,
    forceTier2,
    allowCustomHost,
    updatedAt: new Date().toISOString(),
  };

  const nextLogs = await buildNextLogs({
    action: 'ACTIVATE',
    actor: session.sub,
    url: validated.origin,
    provider: validated.provider,
    tier,
    probeStatus: probe.status,
    latencyMs: probe.latencyMs,
    message: probe.reachable
      ? `Activated ${validated.provider} (${tier.toUpperCase()}) — HTTP ${probe.status} in ${probe.latencyMs}ms`
      : `Activated ${validated.provider} (${tier.toUpperCase()}) — probe failed: ${probe.error || 'unreachable'}`,
  });

  try {
    await updateGlobalConfig([
      {
        operation: 'upsert',
        key: 'active_tunnel',
        value: configValue,
      },
      {
        operation: 'upsert',
        key: 'tunnel_logs',
        value: nextLogs,
      },
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update Global Config';
    return Response.json({ error: message }, { status: 502 });
  }

  return Response.json(
    {
      ok: true,
      active: configValue,
      tier,
      probe,
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function DELETE(request: Request) {
  const session = getAuthenticatedAdmin(request);
  if (!session) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const nextLogs = await buildNextLogs({
    action: 'DISCONNECT',
    actor: session.sub,
    message: 'Disconnected active tunnel.',
  });

  try {
    await updateGlobalConfig([
      {
        operation: 'delete',
        key: 'active_tunnel',
      },
      {
        operation: 'upsert',
        key: 'tunnel_logs',
        value: nextLogs,
      },
    ]);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to clear Global Config';
    return Response.json({ error: message }, { status: 502 });
  }

  return Response.json(
    { ok: true, active: null },
    { status: 200, headers: { 'Cache-Control': 'no-store' } }
  );
}
