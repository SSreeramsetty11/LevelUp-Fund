# Data-minimized application deployment

The live site is still in **Test mode**. Keep it there and use made-up
information throughout this rollout. This change replaces the legacy income,
identity, and conditional-grant fields with:

- full name;
- email address;
- certification exam choice;
- practice score of at least 85%;
- a PNG, JPEG, or WebP score screenshot no larger than 500 KB;
- a short career or education answer; and
- a financial-need confirmation.

The form and protected submission endpoint accept only the approved fields
listed above.

## 1. Prepare a short maintenance window

The Edge Function, database allowlist, and website must agree on the same
fields. While switching them, leave Test mode visible and do not invite anyone
to submit an application.

## 2. Apply the database migration

1. Open Supabase **SQL Editor → New query**.
2. Copy the complete contents of
   `supabase/migrations/202612070001_data_minimized_applications.sql`.
3. Paste it into the SQL Editor and click **Run** once.
4. Continue only when the result says **Success**.

The migration preserves existing application rows. It does not expose them or
delete legacy values.

## 3. Deploy the updated Edge Function

From the repository folder in the VS Code terminal:

```powershell
npm install
npx supabase login
npx supabase functions deploy submit-application --project-ref waxwxtsgkarisigrfncp --no-verify-jwt
```

`--no-verify-jwt` is intentional for this public endpoint. The function
performs its own exact-origin, Turnstile, rate-limit, input-validation, and
least-privilege database checks.

Do not add a service-role key to the repository. The existing
`TURNSTILE_SECRET_KEY` and `RATE_LIMIT_SECRET` remain hosted Supabase
secrets.

## 4. Run local checks

```powershell
npm run test:security
npm run update:csp
npm run check:security
npm audit
```

Do not publish with a failing command.

## 5. Publish and test the website

1. Push the reviewed website commit and wait for GitHub Pages to finish.
2. Open the HTTPS `apply.html` page.
3. Submit one fake application with an 85–100 score and a small sample image.
4. Confirm the application appears exactly once in the admin dashboard.
5. Confirm the dashboard shows the score, screenshot, short answer, and
   financial-need confirmation.
6. Confirm an admin can change status and notes, but cannot edit applicant
   answers or the score.
7. Test a score below 85, a missing confirmation, an unsupported file, and a
   file larger than 500 KB. Each must be rejected.

## 6. Recheck the database boundary

Use the publishable browser key to attempt a direct empty insert into
`levelup_applications`. It must fail with HTTP 401 or 403. Public reads must
also fail, while the protected form must still work.

## 7. Before leaving Test mode

- HCB has reviewed the final application, privacy notice, data policy, payment
  workflow, retention schedule, and applicant-support process.
- Each admin uses an individual account and can see the same pending and past
  decisions.
- A signed-in non-admin cannot read or change applications.
- Password recovery, support requests, and deletion workflows work.
- The approved applicant email clearly explains the quick Zoom checkout,
  direct vendor payment, no cash transfer, and no sharing of card details.

Turnstile and rate limits reduce abuse; they do not prove identity, financial
need, or authorship. Never weaken database permissions to fix an outage.
