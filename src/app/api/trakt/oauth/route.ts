export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function credentials() {
  const clientId = process.env.NEXT_PUBLIC_TRAKT_CLIENT_ID;
  const clientSecret = process.env.TRAKT_CLIENT_SECRET;
  const redirectUri = process.env.NEXT_PUBLIC_TRAKT_REDIRECT_URI;
  return clientId && clientSecret && redirectUri ? {
    client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
  } : null;
}

const noStore = { "Cache-Control": "no-store" };

export function GET() {
  return Response.json({ configured: Boolean(credentials()) }, { headers: noStore });
}

export async function POST(request: Request) {
  const configuration = credentials();
  if (!configuration) return new Response(null, { status: 503, headers: noStore });
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return new Response(null, { status: 403, headers: noStore });
  }

  try {
    const { action, value } = await request.json() ?? {};
    if (typeof value !== "string" || !value.trim() || value.length > 4096 ||
      !["exchange", "refresh", "revoke"].includes(action)) {
      return new Response(null, { status: 400, headers: noStore });
    }
    const fields = action === "exchange" ? { code: value, grant_type: "authorization_code" }
      : action === "refresh" ? { refresh_token: value, grant_type: "refresh_token" }
      : { token: value };
    const upstream = await fetch(`https://api.trakt.tv/oauth/${action === "revoke" ? "revoke" : "token"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...configuration, ...fields }),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
      redirect: "error",
    });
    if (!upstream.ok) return new Response(null, { status: 502, headers: noStore });
    if (action === "revoke") return new Response(null, { status: 204, headers: noStore });
    const { access_token, refresh_token, token_type, expires_in, created_at } = await upstream.json();
    return Response.json({ access_token, refresh_token, token_type, expires_in, created_at }, { headers: noStore });
  } catch {
    return new Response(null, { status: 502, headers: noStore });
  }
}
