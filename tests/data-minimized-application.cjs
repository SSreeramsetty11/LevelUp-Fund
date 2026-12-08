const { PGlite } = require('@electric-sql/pglite');
const fs = require('node:fs');
const assert = require('node:assert/strict');

const migrations = [
  '202611100001_shared_admin.sql',
  '202611110001_age_confirmation.sql',
  '202611130001_household_income.sql',
  '202611130003_security_hardening.sql',
  '202611130002_require_household_income.sql',
  '202611130004_submission_gateway.sql',
  '202611130005_lock_direct_submissions.sql',
  '202612070001_data_minimized_applications.sql'
];

function readMigration(name) {
  return fs.readFileSync(`supabase/migrations/${name}`, 'utf8');
}

async function expectDenied(db, sql, pattern = /permission denied|row-level security/i) {
  let error;
  try {
    await db.exec(sql);
  } catch (caught) {
    error = caught;
  } finally {
    await db.exec('reset role;');
  }
  assert.ok(error, 'expected statement to be denied');
  assert.match(error.message, pattern);
}

(async () => {
  const db = new PGlite();
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    grant usage on schema public to anon, authenticated, service_role;
  `);
  for (const migration of migrations) await db.exec(readMigration(migration));

  const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await db.exec(`
    insert into auth.users(id) values ('${adminId}'), ('${otherId}');
    insert into public.levelup_admins(user_id) values ('${adminId}');
  `);

  const columns = `submission_key,name,email,certification,career_impact,
    practice_score,practice_score_screenshot,financial_need_confirmed`;
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  const values = (overrides = {}) => {
    const value = {
      key: '11111111-1111-4111-8111-111111111111',
      name: 'Sample Applicant',
      email: 'sample@example.com',
      certification: 'Example Certification',
      impact: 'This certification will help my education.',
      score: '92',
      screenshot: png,
      need: 'true',
      ...overrides
    };
    return `'${value.key}','${value.name}','${value.email}','${value.certification}',
      '${value.impact}',${value.score},'${value.screenshot}',${value.need}`;
  };

  await db.exec(`
    set role service_role;
    insert into public.levelup_applications(${columns}) values (${values()});
    insert into public.levelup_applications(${columns}) values (${values()})
      on conflict (submission_key) do nothing;
    reset role;
  `);
  const count = await db.query('select count(*)::integer count from public.levelup_applications');
  assert.equal(count.rows[0].count, 1, 'a retry must not create a duplicate');

  await expectDenied(db, `
    set role anon;
    insert into public.levelup_applications(${columns}) values
      (${values({ key: '22222222-2222-4222-8222-222222222222' })});
  `);
  await expectDenied(db, `
    set role service_role;
    insert into public.levelup_applications(${columns}) values
      (${values({ key: '33333333-3333-4333-8333-333333333333', score: '84.99' })});
  `, /between 85 and 100/i);
  await expectDenied(db, `
    set role service_role;
    insert into public.levelup_applications(${columns}) values
      (${values({ key: '44444444-4444-4444-8444-444444444444', need: 'false' })});
  `, /confirmation is required/i);
  await expectDenied(db, `
    set role service_role;
    insert into public.levelup_applications(${columns}) values
      (${values({ key: '55555555-5555-4555-8555-555555555555', screenshot: 'data:image/png;base64,SGVsbG8=' })});
  `, /does not match/i);
  await expectDenied(db, `
    set role service_role;
    insert into public.levelup_applications(${columns}) values
      (${values({ key: '66666666-6666-4666-8666-666666666666', impact: Array(201).fill('word').join(' ') })});
  `, /200 words/i);

  await expectDenied(db, 'set role anon; select * from public.levelup_applications;');
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub','${otherId}',false);`);
  const otherRows = await db.query('select id from public.levelup_applications');
  assert.equal(otherRows.rows.length, 0);
  await db.exec('reset role;');

  const adminRole = `set role authenticated; select set_config('request.jwt.claim.sub','${adminId}',false);`;
  await expectDenied(db, `${adminRole} update public.levelup_applications set practice_score=99;`);
  await expectDenied(db, `${adminRole} update public.levelup_applications set career_impact='Changed';`);
  await db.exec(`${adminRole}
    update public.levelup_applications set status='Approved', notes='Reviewed';
    reset role;
  `);
  const reviewed = await db.query('select status,notes,practice_score from public.levelup_applications');
  assert.equal(reviewed.rows[0].status, 'Approved');
  assert.equal(reviewed.rows[0].notes, 'Reviewed');
  assert.equal(Number(reviewed.rows[0].practice_score), 92);

  console.log('Data-minimized application migration passed: minimal fields, 85% threshold, image checks, idempotency, RLS and review-only updates.');
  await db.close();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
