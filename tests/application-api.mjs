import fs from 'node:fs';
import assert from 'node:assert/strict';

const source = fs.readFileSync('src/application-api.js', 'utf8');
const { ApplicationSubmissionError, createApplicationApi, submissionErrorMessage } = await import(
  'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
);

const application = {
  id: '42a08e0a-df1a-42f4-82ac-48f657ca5a9c',
  name: 'Sample Student',
  email: 'student@example.com',
  exam: 'Sample Certification',
  practiceScore: 92,
  practiceScoreScreenshot: 'data:image/png;base64,iVBORw0KGgo=',
  careerImpact: 'This certification will help my education.',
  financialNeedConfirmed: true,
  status: 'Accepted',
  notes: 'must not leave the browser',
  practiceScore: 100,
  submittedAt: 'must not leave the browser'
};

let captured;
const api = createApplicationApi({
  supabaseUrl: 'https://project.supabase.co/',
  publishableKey: 'public-key',
  fetchImpl: async (url, options) => {
    captured = { url, options };
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' }
    });
  }
});

await api.submitApplication(application, 'one-use-token', '');
assert.equal(captured.url, 'https://project.supabase.co/functions/v1/submit-application');
assert.equal(captured.options.method, 'POST');
assert.equal(captured.options.headers.apikey, 'public-key');
assert.equal(captured.options.headers.Authorization, undefined);
const body = JSON.parse(captured.options.body);
assert.deepEqual(body, {
  submissionKey: application.id,
  captchaToken: 'one-use-token',
  honeypot: '',
  name: application.name,
  email: application.email,
  exam: application.exam,
  practiceScore: application.practiceScore,
  practiceScoreScreenshot: application.practiceScoreScreenshot,
  careerImpact: application.careerImpact,
  financialNeedConfirmed: true
});
assert.equal('status' in body, false);
assert.equal('notes' in body, false);
assert.equal('householdIncome' in body, false);
assert.equal('candidateId' in body, false);
assert.equal('submittedAt' in body, false);

const limited = createApplicationApi({
  supabaseUrl: 'https://project.supabase.co', publishableKey: 'public-key',
  fetchImpl: async () => new Response(JSON.stringify({ error: 'rate_limited' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '900' }
  })
});
await assert.rejects(limited.submitApplication(application, 'token'), (error) => {
  assert.ok(error instanceof ApplicationSubmissionError);
  assert.equal(error.code, 'rate_limited');
  assert.equal(error.status, 429);
  assert.equal(error.retryAfter, '900');
  assert.match(submissionErrorMessage(error), /Too many/i);
  return true;
});

const malformed = createApplicationApi({
  supabaseUrl: 'https://project.supabase.co', publishableKey: 'public-key',
  fetchImpl: async () => new Response('not json', { status: 200 })
});
await assert.rejects(malformed.submitApplication(application, 'token'), { code: 'invalid_response' });

const offline = createApplicationApi({
  supabaseUrl: 'https://project.supabase.co', publishableKey: 'public-key',
  fetchImpl: async () => { throw new TypeError('private network detail'); }
});
await assert.rejects(offline.submitApplication(application, 'token'), (error) => {
  assert.equal(error.code, 'network_error');
  assert.doesNotMatch(submissionErrorMessage(error), /private network detail/);
  return true;
});

const sharedAdminSource = fs.readFileSync('src/shared-admin.js', 'utf8');
const { createSharedAdmin } = await import(
  'data:text/javascript;base64,' + Buffer.from(sharedAdminSource).toString('base64')
);
let insertedRow;
let selectedColumns;
const adminAdapter = createSharedAdmin({
  from(table) {
    assert.equal(table, 'levelup_applications');
    return {
      insert(row) {
        insertedRow = row;
        return Promise.resolve({ data: null, error: null });
      },
      select(columns) {
        selectedColumns = columns;
        return {
          order: async () => ({
            data: [
              {
                id: 'one', created_at: '2027-01-01T00:00:00Z', name: 'New', email: 'new@example.com',
                certification: 'Certification', career_impact: 'Career answer',
                practice_score: 92, practice_score_screenshot: 'data:image/png;base64,iVBORw0KGgo=',
                financial_need_confirmed: true, status: 'Pending', notes: ''
              },
              {
                id: 'old', created_at: '2026-01-01T00:00:00Z', name: 'Old', email: 'old@example.com',
                certification: 'Certification', career_impact: null,
                practice_score: null, practice_score_screenshot: null,
                financial_need_confirmed: null, status: 'Approved', notes: ''
              }
            ],
            error: null
          })
        };
      }
    };
  }
});
await adminAdapter.submitApplication(application);
assert.deepEqual(insertedRow, {
  submission_key: application.id,
  name: application.name,
  email: application.email,
  certification: application.exam,
  career_impact: application.careerImpact,
  practice_score: application.practiceScore,
  practice_score_screenshot: application.practiceScoreScreenshot,
  financial_need_confirmed: true
});
const savedApplications = await adminAdapter.listApplications();
assert.match(selectedColumns, /practice_score_screenshot/);
assert.equal(savedApplications[0].practiceScore, 92);
assert.equal(savedApplications[0].financialNeedConfirmed, true);
assert.equal(savedApplications[1].careerImpact, null);

console.log('Protected application API checks passed: minimal allowlisted payload, screenshot mapping, public-key header, safe responses, rate-limit handling and network errors.');
