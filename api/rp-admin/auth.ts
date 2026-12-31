import {
  buildClearCookieHeader,
  buildSessionCookieHeader,
  createSessionToken,
  getAuthenticatedAdmin,
  verifyCredentials,
} from '../../lib/auth.js';

export async function GET(request: Request) {
  const session = getAuthenticatedAdmin(request);
  if (!session) {
    return Response.json({ authenticated: false }, { status: 200 });
  }
  return Response.json({ authenticated: true, username: session.sub }, { status: 200 });
}

export async function POST(request: Request) {
  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    return Response.json({ error: 'Username and password are required.' }, { status: 400 });
  }

  try {
    if (!verifyCredentials(username, password)) {
      return Response.json({ error: 'Invalid username or password.' }, { status: 401 });
    }

    const token = createSessionToken(username);
    return Response.json(
      { ok: true, username },
      {
        status: 200,
        headers: {
          'Set-Cookie': buildSessionCookieHeader(token, request.url),
          'Cache-Control': 'no-store',
        },
      }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Authentication configuration error';
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  return Response.json(
    { ok: true },
    {
      status: 200,
      headers: {
        'Set-Cookie': buildClearCookieHeader(request.url),
        'Cache-Control': 'no-store',
      },
    }
  );
}
