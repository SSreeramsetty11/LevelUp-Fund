# Security setup and launch status

The website is approved for live production use on `https://levelupfund.us`.
Keep using the protected submission path, row-level security, and the checks
below whenever the application, support form, or admin tools change.

## Current security boundary

- The browser contains only the public Supabase publishable key and public
  Turnstile site key. Private keys belong only in hosted Supabase settings.
- Public applications go through the `submit-application` Edge Function.
- The function verifies the exact site origin `https://levelupfund.us` and
  Turnstile hostname `levelupfund.us`, validates every accepted field, rate
  limits IP and email hashes, and inserts an explicit database allowlist.
- Row-level security blocks public reads. Only individually allowlisted admins
  can review applications, and they can update only status and internal notes.
- Practice screenshots must be PNG, JPEG, or WebP, must match their declared
  file signature, and must be no larger than 500 KB.

## Required cutover for the simplified application

Follow `SUBMISSION_PROTECTION_SETUP.md` in order. The live form must stay on
the protected path:

1. `supabase/migrations/202612070001_data_minimized_applications.sql` succeeds.
2. The updated `submit-application` Edge Function is deployed.
3. Local security tests and the browser CSP check pass.
4. One live application appears exactly once in the admin dashboard.
5. A direct REST insert with the publishable key still fails.

Do not disable row-level security or restore anonymous database inserts as a
shortcut.

## Administrator and account checks

- Keep public sign-ups disabled in Supabase Auth.
- Give every administrator a separate account and allowlist entry.
- Keep Turnstile enabled for login and password recovery.
- Test successful login, rejected non-admin login, password recovery, logout,
  and access from both authorized administrator accounts.
- Remove access promptly when an administrator leaves.

## Browser and dependency checks

Run these before deployment:

```bash
npm install
npm run test:security
npm run update:csp
npm run check:security
npm audit
```

The site pins its browser dependencies. GitHub Pages enforces HTTPS, but a meta
CSP cannot provide every HTTP security header. Never place passwords, Supabase
secret keys, the Turnstile secret, applicant records, or reset links in GitHub,
screenshots, or chat.

## Program and privacy approval

HCB has reviewed the application wording, financial-need process, payment
workflow, privacy notice, retention schedule, incident contact, and process for
applicants who may be minors. The application still collects a name, email, and
score screenshot, so it is data-minimized—not literally free of personal
information.
