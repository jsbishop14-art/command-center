// The two pages anyone may open without signing in, for Google's consent screen (CC21; Josh, 2026-12-25: "B /
// keep family name out of it"). Each is one whole answer with no picture, font or script from another address,
// because only these two addresses are let past the Cloudflare login. No names, email addresses or jobs here,
// and nothing read from the app: this file imports only the two addresses.
import { PUBLIC_PAGES } from "./public-paths";

const page = (title: string, body: string): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
<style>
body{margin:0;background:#f1f1f8;color:#1f1f2e;font:17px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{box-sizing:border-box;max-width:720px;margin:0 auto;padding:40px 20px 56px}
header{display:flex;align-items:center;gap:12px;margin-bottom:28px;font-weight:600}
h1{margin:0 0 12px;font-size:30px;line-height:1.2;font-weight:600}
h2{margin:32px 0 6px;font-size:20px;font-weight:600}
p,ul{margin:0 0 12px}ul{padding-left:22px}li{margin-bottom:6px}
a{color:#3d3a8c}a:focus-visible{outline:3px solid #6f6bd0;outline-offset:2px}
footer{margin-top:36px;padding-top:16px;border-top:1px solid #d5d5e4;color:#5b5b70;font-size:15px}
</style>
</head>
<body>
<main>
<header><svg width="36" height="36" viewBox="0 0 512 512" aria-hidden="true"><rect width="512" height="512" rx="112" fill="#3d3a8c"/><g fill="#fff"><rect x="112" y="118" width="288" height="118" rx="30"/><rect x="112" y="268" width="128" height="126" rx="30" opacity=".62"/><rect x="272" y="268" width="128" height="126" rx="30" opacity=".62"/></g></svg>Command Center</header>
${body}
</main>
</body>
</html>
`;

const ABOUT = page(
  "Command Center",
  `<h1>One place for work and home</h1>
<p>Command Center is a private app for one household. It puts the day's calendar, email that needs an answer, notes, tasks and job schedules on one screen.</p>
<p>It runs on a computer in the home of the people who use it. It is not sold, has no advertising, and nobody else can sign up.</p>
<h2>Why it asks for a Google sign-in</h2>
<ul>
<li><strong>Calendar:</strong> to show the day and the week, and to add an appointment the person agreed to.</li>
<li><strong>Gmail:</strong> to find messages that need an answer, write drafts, and send the person's own summary and receipts to addresses they chose.</li>
<li><strong>Sheets:</strong> to read one sheet the person picks. It never changes a sheet.</li>
</ul>
<p>Each connection is made by the person who owns the account, and can be removed at any time.</p>
<footer><a href="${PUBLIC_PAGES.privacy}">Privacy policy</a></footer>`,
);

const PRIVACY = page(
  "Privacy policy: Command Center",
  `<h1>Privacy policy</h1>
<p>Last changed December 25, 2026.</p>
<p>Command Center is a private app for one household. It is not offered to the public. This page says what it does with information from a Google account that one of its users connects.</p>
<h2>What it reads</h2>
<ul>
<li><strong>Calendar:</strong> events, with their times, places and titles.</li>
<li><strong>Gmail:</strong> messages, their senders, subjects and attached files.</li>
<li><strong>Sheets:</strong> one tab of one sheet the user picks.</li>
</ul>
<h2>What it does with it</h2>
<ul>
<li>Shows the user their day, their week, and messages that need an answer.</li>
<li>Finds appointments, receipts, packages and trips in messages. Receipts and trips wait for the user's yes.</li>
<li>Adds appointments both sides agreed on to the user's own calendar, and removes only what it added.</li>
<li>Writes email drafts. It sends email only to two kinds of address the user has set: their own, and the one that takes their receipts.</li>
</ul>
<h2>Where it is kept</h2>
<p>On the computer in the home where the app runs. The keys to a Google account are kept encrypted. Words taken from a message for a to-do item are deleted 30 days after the item is closed; its title stays. Other records, such as receipts and trips, stay on that computer.</p>
<h2>Who else sees it</h2>
<ul>
<li>Information is never sold, and never used for advertising.</li>
<li>To sort messages and suggest replies, parts of some messages are sent to Claude, an AI service run by Anthropic.</li>
<li>Appointments, and receipts the user approved, go to the job software or the bookkeeping address the user chose.</li>
<li>The address of an appointment is looked up in Apple Maps for the driving time.</li>
<li>Nobody else is given information from a Google account, unless the law requires it.</li>
</ul>
<p>Command Center's use and transfer of information received from Google APIs follows the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including its Limited Use requirements.</p>
<h2>Taking it back</h2>
<p>Disconnect in the app's settings deletes the key to that account. A user can also remove Command Center on Google's own page, <a href="https://myaccount.google.com/connections">Google Account connections</a>. After either one, the app can read nothing more from that account.</p>
<h2>Questions</h2>
<p>Write to the support address on Google's sign-in screen for Command Center.</p>
<footer><a href="${PUBLIC_PAGES.about}">About Command Center</a></footer>`,
);

export const PUBLIC_HTML = { about: ABOUT, privacy: PRIVACY };

export const publicPage = (which: keyof typeof PUBLIC_HTML): Response =>
  new Response(PUBLIC_HTML[which], {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    },
  });
