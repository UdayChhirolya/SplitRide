// Sends one SplitRide push through Firebase Cloud Messaging (HTTP v1).
//
// Called only by the database (enqueue_push, through pg_net) with the secret
// the database made, in `x-push-secret`; checked with push_secret_ok(). Deploy
// with JWT verification OFF; that secret is the check.
//
// One secret (Supabase → Edge Functions → Secrets), never in the app:
//   FCM_SERVICE_ACCOUNT       the Firebase service-account JSON, whole
// Provided by Supabase: SUPABASE_URL, SUPABASE_SECRET_KEYS (or the legacy SUPABASE_SERVICE_ROLE_KEY).

import { createClient } from 'npm:@supabase/supabase-js@2';

type Msg = { id?: number; user_id: string; title: string; body: string; url?: string | null };
type Account = { project_id: string; client_email: string; private_key: string };

// Server key Supabase gives every function: the new secret key, or the legacy service_role key.
const serverKey = (() => {
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}'); if (k.default) return String(k.default); } catch { /* fall back */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
})();
const db = createClient(Deno.env.get('SUPABASE_URL')!, serverKey, { auth: { persistSession: false } });
const account: Account = JSON.parse(Deno.env.get('FCM_SERVICE_ACCOUNT') ?? '{}');

const b64url = (data: ArrayBuffer | string) =>
  btoa(typeof data === 'string' ? data : String.fromCharCode(...new Uint8Array(data)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let cached: { token: string; until: number } | null = null;
async function accessToken(): Promise<string> {
  if (cached && cached.until > Date.now() + 60_000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const pem = account.private_key.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(`${head}.${claim}`));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`token ${res.status}`);
  const j = await res.json();
  cached = { token: j.access_token, until: Date.now() + j.expires_in * 1000 };
  return cached.token;
}

Deno.serve(async (req) => {
  const given = req.headers.get('x-push-secret') ?? '';
  if (req.method !== 'POST' || given.length < 32) return new Response('forbidden', { status: 403 });
  const { data: okay } = await db.rpc('push_secret_ok', { p: given });
  if (okay !== true) return new Response('forbidden', { status: 403 });
  if (!account.private_key) return new Response('FCM_SERVICE_ACCOUNT is not set', { status: 503 });
  let msg: Msg;
  try { msg = await req.json(); } catch { return new Response('bad json', { status: 400 }); }
  if (!msg.user_id || !msg.title) return new Response('bad message', { status: 400 });

  const { data: rows, error } = await db.from('push_tokens').select('token').eq('user_id', msg.user_id);
  if (error) return new Response(error.message, { status: 500 });
  if (!rows?.length) return Response.json({ sent: 0 });

  const auth = await accessToken();
  let sent = 0;
  for (const { token } of rows) {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: msg.title, body: msg.body },
          data: { url: msg.url ?? '', title: msg.title, body: msg.body },
          android: { priority: 'HIGH', notification: { channel_id: 'alerts', color: '#1F7A4D', sound: 'default' } },
        },
      }),
    });
    if (res.ok) { sent++; continue; }
    const text = await res.text();
    // The app was uninstalled or the token rotated: forget it.
    if (res.status === 404 || text.includes('UNREGISTERED')) {
      await db.from('push_tokens').delete().eq('token', token);
    } else {
      console.error('fcm', res.status, text.slice(0, 300));
    }
  }
  return Response.json({ sent });
});
