import assert from "node:assert/strict";
import fs from "node:fs";

const read = (path) => fs.readFileSync(path, "utf8");
const apply = read("apply.html");
const home = read("index.html");
const application = read("src/application.js");
const api = read("src/application-api.js");
const admin = read("src/shared-admin.js");
const legacyBrand = ["Hack", "Club", "Bank"].join(" ");
const publicPages = [
  home,
  apply,
  read("privacy.html"),
  read("data-policy.html"),
  read("support.html"),
  read("team.html")
];

for (const id of [
  "full-name",
  "email",
  "exam-name",
  "practice-score",
  "practice-score-screenshot",
  "career-impact",
  "financial-need"
]) {
  assert.match(apply, new RegExp(`id=["']${id}["']`), `missing application field ${id}`);
}
assert.match(apply, /id="practice-score"[\s\S]*?min="85"[\s\S]*?max="100"/);
assert.match(apply, /accept="image\/png,image\/jpeg,image\/webp"/);
assert.match(
  apply,
  /I confirm that I cannot afford this exam fee out of pocket and have earned at least 85% on a practice exam\./
);

for (const forbidden of [
  "candidate-id",
  "household-income",
  "grant-amount",
  "photo-id",
  "certification-url",
  "test-date",
  "Conditional Grant"
]) {
  assert.doesNotMatch(apply, new RegExp(forbidden, "i"), `legacy field or copy remains: ${forbidden}`);
}

assert.match(application, /score >= 85/);
assert.match(application, /MAX_SCREENSHOT_BYTES = 500 \* 1024/);
assert.match(api, /practiceScoreScreenshot/);
assert.doesNotMatch(api, /householdIncome|candidateId|examProvider|requestedAmount/);
assert.match(admin, /financial_need_confirmed/);
assert.doesNotMatch(admin, /household_income|exam_provider|certification_url/);

assert.match(home, /quick Zoom call/);
assert.match(home, /pays the testing vendor directly/);
assert.match(home, /no cash transfers and no card details shared/);
assert.doesNotMatch(home, /Practice test sent|Prepare practice-test email|Sapling|Conditional grant agreement/i);

for (const page of publicPages) {
  assert.equal(page.includes(legacyBrand), false);
  assert.match(page, /https:\/\/hackclub\.com\/hcb/);
}

console.log("Data-minimized frontend checks passed: exact fields, 85% validation, direct-payment copy, admin mapping and HCB branding.");
