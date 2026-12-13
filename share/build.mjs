// Packs the live ride viewer for hosting (Netlify): writes share-dist/ and
// store/upload/SplitRide-live.zip. Uses only the public URL and publishable
// key from .env (never a secret key). Run: npm run share:dist
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const env = Object.fromEntries(
  fs.readFileSync(here('../.env'), 'utf8').split('\n')
    .map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)).filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, '')]),
);
const url = env.EXPO_PUBLIC_SUPABASE_URL;
const key = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !key) throw new Error('Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env');
if (/sb_secret_|service_role/.test(key)) throw new Error('That is a secret key. The viewer only uses the publishable key.');

const out = here('../share-dist/');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out + 'vendor', { recursive: true });
for (const f of ['index.html', 'app.js', 'style.css']) fs.copyFileSync(here(f), out + f);
fs.writeFileSync(out + 'config.js', `window.SPLITRIDE_LIVE = ${JSON.stringify({ url, key })};\n`);
fs.copyFileSync(here('../node_modules/leaflet/dist/leaflet.js'), out + 'vendor/leaflet.js');
fs.copyFileSync(here('../node_modules/leaflet/dist/leaflet.css'), out + 'vendor/leaflet.css');
fs.copyFileSync(here('../assets/ride-bike.png'), out + 'ride-bike.png');
fs.copyFileSync(here('../assets/favicon.png'), out + 'favicon.png');
fs.writeFileSync(out + '_headers', `/*
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Robots-Tag: noindex, nofollow
  Permissions-Policy: camera=(), microphone=(), geolocation=(self)
  Content-Security-Policy: default-src 'self'; img-src 'self' https://tile.openstreetmap.org data:; connect-src ${url}; style-src 'self' 'unsafe-inline'; script-src 'self'
  Cache-Control: no-cache
`);
fs.writeFileSync(out + 'robots.txt', 'User-agent: *\nDisallow: /\n');
fs.mkdirSync(here('../store/upload'), { recursive: true });
const zip = here('../store/upload/SplitRide-live.zip');
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.'], { cwd: out });
console.log('Packed share-dist/ and store/upload/SplitRide-live.zip');
