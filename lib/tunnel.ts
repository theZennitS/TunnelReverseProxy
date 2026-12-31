export interface TunnelConfig {
  url: string;
  provider: string;
  forceTier2: boolean;
  allowCustomHost: boolean;
  updatedAt: string;
}

export interface TunnelLogEntry {
  id: string;
  timestamp: string;
  action: 'ACTIVATE' | 'DISCONNECT' | 'ERROR';
  actor: string;
  url?: string;
  provider?: string;
  tier?: 'tier1' | 'tier2';
  probeStatus?: number;
  latencyMs?: number;
  message: string;
}

interface ProviderRule {
  name: string;
  pattern: RegExp;
  needsTier2?: boolean;
}

const PROVIDER_RULES: ProviderRule[] = [
  { name: 'Cloudflare Quick Tunnel', pattern: /^[a-z0-9-]+\.trycloudflare\.com$/i },
  {
    name: 'ngrok',
    pattern: /^[a-z0-9-]+\.(ngrok-free\.app|ngrok-free\.dev|ngrok\.io|ngrok\.app)$/i,
    needsTier2: true,
  },
  { name: 'Localtunnel', pattern: /^[a-z0-9-]+\.loca\.lt$/i, needsTier2: true },
  { name: 'Pinggy', pattern: /^[a-z0-9-]+\.(pinggy\.link|a\.free\.pinggy\.link)$/i },
  { name: 'Microsoft Dev Tunnels', pattern: /^[a-z0-9-]+\.devtunnels\.ms$/i },
  { name: 'Tailscale Funnel', pattern: /^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i },
  { name: 'Serveo', pattern: /^[a-z0-9-]+\.(serveo\.net|serveousercontent\.com)$/i },
];

const PRIVATE_OR_LOCAL_HOST =
  /^(localhost|.*\.localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.0\.0\.0|\[?::1\]?|\[?::\]?|\[?fc|\[?fd|\[?fe80:)/i;

const IPV4_LITERAL = /^\d{1,3}(\.\d{1,3}){3}$/;

export function detectProvider(hostname: string): { name: string; known: boolean; needsTier2: boolean } {
  for (const rule of PROVIDER_RULES) {
    if (rule.pattern.test(hostname)) {
      return { name: rule.name, known: true, needsTier2: Boolean(rule.needsTier2) };
    }
  }
  return { name: 'Custom HTTPS', known: false, needsTier2: false };
}

export function needsTier2Proxy(hostname: string, forceTier2 = false): boolean {
  if (forceTier2) return true;
  return detectProvider(hostname).needsTier2;
}

export function isSelfHost(hostname: string, requestHostname?: string): boolean {
  const normalized = hostname.toLowerCase();
  const candidates = [
    requestHostname,
    process.env.VERCEL_PROJECT_PRODUCTION_URL,
    process.env.VERCEL_URL,
  ]
    .filter((v): v is string => Boolean(v))
    .map((v) => v.toLowerCase().split(':')[0]);

  return candidates.includes(normalized);
}

export interface ValidationResult {
  ok: true;
  origin: string;
  hostname: string;
  provider: string;
  needsTier2: boolean;
}

export interface ValidationError {
  ok: false;
  error: string;
}

/**
 * Validates and normalizes a tunnel URL against protocol, SSRF, self-loop, and provider rules.
 */
export function validateTunnelUrl(
  raw: string,
  allowCustomHost: boolean,
  requestHostname?: string
): ValidationResult | ValidationError {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { ok: false, error: 'Invalid URL format. Expected https://...' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only https:// tunnel URLs are allowed.' };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: 'Embedded URL credentials are not allowed.' };
  }

  const host = parsed.hostname.toLowerCase();

  if (PRIVATE_OR_LOCAL_HOST.test(host) || IPV4_LITERAL.test(host) || host.startsWith('[')) {
    return { ok: false, error: 'Private, loopback, or literal IP addresses are blocked.' };
  }

  if (isSelfHost(host, requestHostname)) {
    return { ok: false, error: 'Cannot proxy to this Vercel deployment itself (loop blocked).' };
  }

  const detected = detectProvider(host);
  if (!detected.known && !allowCustomHost) {
    return {
      ok: false,
      error: 'Host is not a recognized tunnel provider. Enable "Allow any custom HTTPS host" to load it.',
    };
  }

  return {
    ok: true,
    origin: parsed.origin,
    hostname: host,
    provider: detected.name,
    needsTier2: detected.needsTier2,
  };
}
