// Builds the two public pages Google Play asks for, from the same text the app shows:
//   store/site/index.html           privacy policy
//   store/site/delete-account.html  how to delete your account and data
// Run: CONTACT_EMAIL=you@example.com node store/build-pages.mjs
import fs from 'node:fs';
import { MAKER, POLICY, POLICY_INTRO, POLICY_UPDATED } from '../src/domain/privacyPolicy.ts';

const email = process.env.CONTACT_EMAIL || '';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const contact = email
  ? `Email <a href="mailto:${esc(email)}">${esc(email)}</a>.`
  : 'Write to the developer at the email shown on SplitRide’s Google Play page.';

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · SplitRide</title>
<style>
:root{color-scheme:light dark;--bg:#F7F7F5;--card:#fff;--text:#171918;--muted:#5d625c;--brand:#1F7A4D;--line:#e4e5e1}
@media (prefers-color-scheme:dark){:root{--bg:#0B0C0B;--card:#161816;--text:#F2F3F0;--muted:#a3a8a1;--brand:#3DBE7E;--line:#262826}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,sans-serif}
main{max-width:720px;margin:0 auto;padding:48px 20px 72px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;font-size:18px;color:var(--brand);margin-bottom:28px}
.brand i{width:30px;height:30px;border-radius:9px;background:var(--brand);display:inline-block}
h1{font-size:34px;line-height:1.15;letter-spacing:-.02em;margin:0 0 8px}
.date{color:var(--muted);font-size:14px;margin:0 0 24px}
section{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px 22px;margin:16px 0}
h2{font-size:18px;margin:0 0 8px}p{margin:8px 0;color:var(--muted)}section p:first-of-type{margin-top:0}
ol{padding-left:22px;color:var(--muted)}a{color:var(--brand)}
nav{margin-top:32px;font-size:14px;color:var(--muted)}
</style></head><body><main>
<div class="brand"><i></i>SplitRide</div>
${body}
<nav><a href="index.html">Privacy policy</a> · <a href="delete-account.html">Delete your account</a><br>SplitRide is designed and built by ${MAKER}.</nav>
</main></body></html>
`;

const privacy = page('Privacy policy', `
<h1>Privacy policy</h1>
<p class="date">SplitRide by ${MAKER} · Updated ${POLICY_UPDATED}</p>
<p>${esc(POLICY_INTRO)}</p>
${POLICY.map((s) => `<section><h2>${esc(s.title)}</h2>${s.body.map((p) => `<p>${esc(p)}</p>`).join('')}${s.title.startsWith('Changes') ? `<p>${contact}</p>` : ''}</section>`).join('\n')}
`);

const del = page('Delete your account', `
<h1>Delete your SplitRide account</h1>
<p class="date">SplitRide by ${MAKER} · Updated ${POLICY_UPDATED}</p>
<section><h2>In the app (instant)</h2>
<ol><li>Open SplitRide.</li><li>Tap your photo at the top of Home, then Settings.</li><li>Scroll to <b>Privacy and account</b> and tap <b>Delete account</b>, then confirm.</li></ol></section>
<section><h2>Without the app</h2><p>If you no longer have the app, ask for deletion by email. Give the name you used and your bike’s name so the right account is found. ${contact} The account is deleted within 30 days.</p></section>
<section><h2>What is deleted</h2>
<p>Your name, profile photo, private documents, notification tokens, recovery code and sign-in.</p>
<p>If you ride the bike alone: the bike too, with all its rides, routes, refills, payments, costs, parking spot, places, photos and documents.</p></section>
<section><h2>What is kept, and why</h2>
<p>If you share the bike with a partner, the rides and petrol you shared stay with them, labelled “Former rider” with no name or photo, because their petrol split depends on that history. They are deleted when your partner deletes their own account. Nothing else is kept.</p></section>
`);

fs.mkdirSync(new URL('./site/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./site/index.html', import.meta.url), privacy);
fs.writeFileSync(new URL('./site/delete-account.html', import.meta.url), del);
console.log('wrote store/site/index.html and store/site/delete-account.html', email ? `with ${email}` : 'without an email (set CONTACT_EMAIL)');
