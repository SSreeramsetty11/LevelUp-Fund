import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.50.0/+esm";
import { createSharedAdmin } from "./shared-admin.js";
import { createAuthCaptcha } from "./auth-captcha.js";
import { createApplicationApi, submissionErrorMessage } from "./application-api.js";
import { PROTECTED_SUBMISSION_ENABLED, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, TURNSTILE_SITE_KEY } from "./supabase-config.js";

const MAX_SCREENSHOT_BYTES = 500 * 1024;
const ALLOWED_SCREENSHOT_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

const backend = createSharedAdmin(createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
}));
const applicationApi = createApplicationApi({
  supabaseUrl: SUPABASE_URL,
  publishableKey: SUPABASE_PUBLISHABLE_KEY
});
const grantForm = document.getElementById("grant-form");
const formError = document.getElementById("form-error");
const successDialog = document.getElementById("success-dialog");
const submissionCaptcha = createAuthCaptcha({
  siteKey: PROTECTED_SUBMISSION_ENABLED ? TURNSTILE_SITE_KEY : "",
  container: document.getElementById("application-turnstile"),
  status: document.getElementById("application-turnstile-status"),
  action: "application_submit"
});

function makeId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let submissionId = makeId();
if (PROTECTED_SUBMISSION_ENABLED) submissionCaptcha.prepare();

function showFieldError(field, message) {
  const error = document.getElementById(`${field.id}-error`);
  if (!error) return;
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-describedby", error.id);
  error.textContent = message;
  error.classList.remove("hidden");
}

function clearFieldError(field) {
  const error = document.getElementById(`${field.id}-error`);
  if (!error) return;
  field.removeAttribute("aria-invalid");
  field.removeAttribute("aria-describedby");
  field.removeAttribute("data-valid");
  error.textContent = "";
  error.classList.add("hidden");
}

grantForm.querySelectorAll("input, textarea").forEach((field) => {
  field.addEventListener("input", () => clearFieldError(field));
  field.addEventListener("change", () => clearFieldError(field));
});

function countWords(value) {
  const text = value.trim();
  return text ? text.split(/\s+/u).length : 0;
}

const careerImpact = document.getElementById("career-impact");
const careerImpactCount = document.getElementById("career-impact-count");
const careerImpactFill = document.getElementById("career-impact-meter-fill");
function updateCareerImpactCount() {
  const words = countWords(careerImpact.value);
  careerImpactCount.textContent = `${words} / 200 words`;
  careerImpactFill.style.transform = `scaleX(${Math.min(1, words / 200).toFixed(3)})`;
  careerImpactFill.dataset.level = words > 200 ? "over" : words >= 180 ? "near" : "ok";
}
careerImpact.addEventListener("input", updateCareerImpactCount);

function fieldMessage(field) {
  const value = typeof field.value === "string" ? field.value.trim() : "";
  switch (field.id) {
    case "full-name":
      return value ? "" : "Enter your full name.";
    case "email":
      return value && field.validity.valid ? "" : "Enter a valid email address.";
    case "exam-name":
      return value ? "" : "Enter the certification exam you plan to take.";
    case "practice-score": {
      const score = Number(field.value);
      return field.value !== "" && field.validity.valid && Number.isFinite(score) && score >= 85 && score <= 100
        ? ""
        : "Enter a practice test score between 85 and 100.";
    }
    case "practice-score-screenshot": {
      const file = field.files && field.files[0];
      if (!file) return "Upload a screenshot of your practice test score.";
      if (!ALLOWED_SCREENSHOT_TYPES.has(file.type)) return "Upload a PNG, JPG, or WebP image.";
      if (file.size > MAX_SCREENSHOT_BYTES) return "The screenshot must be 500 KB or smaller.";
      return "";
    }
    case "career-impact": {
      const words = countWords(field.value);
      if (!value) return "Explain briefly how this certification will help your career or education.";
      if (words > 200) return "Keep your answer to 200 words or fewer.";
      return "";
    }
    case "financial-need":
      return field.checked ? "" : "Confirm that you meet the financial-need and practice-score requirements.";
    default:
      return "";
  }
}

grantForm.querySelectorAll("input[type=text], input[type=email], input[type=number], textarea").forEach((field) => {
  field.addEventListener("blur", () => {
    if (!field.value.trim()) return;
    const message = fieldMessage(field);
    if (message) showFieldError(field, message);
    else {
      clearFieldError(field);
      field.dataset.valid = "true";
    }
  });
});

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(new Error("file_read_failed")));
    reader.readAsDataURL(file);
  });
}

grantForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  formError.classList.add("hidden");
  formError.textContent = "";
  grantForm.querySelectorAll("input, textarea").forEach(clearFieldError);

  const fields = [
    document.getElementById("full-name"),
    document.getElementById("email"),
    document.getElementById("exam-name"),
    document.getElementById("practice-score"),
    document.getElementById("practice-score-screenshot"),
    careerImpact,
    document.getElementById("financial-need")
  ];
  let firstInvalid = null;
  for (const field of fields) {
    const message = fieldMessage(field);
    if (message) {
      showFieldError(field, message);
      if (!firstInvalid) firstInvalid = field;
    }
  }
  if (firstInvalid) {
    formError.textContent = "Please check the highlighted fields.";
    formError.classList.remove("hidden");
    firstInvalid.focus();
    return;
  }

  const screenshotField = document.getElementById("practice-score-screenshot");
  let screenshotData;
  try {
    screenshotData = await readFileAsDataUrl(screenshotField.files[0]);
  } catch {
    showFieldError(screenshotField, "The screenshot could not be read. Choose the file again.");
    formError.textContent = "Please choose the screenshot again.";
    formError.classList.remove("hidden");
    screenshotField.focus();
    return;
  }

  const application = {
    id: submissionId,
    name: document.getElementById("full-name").value.trim(),
    email: document.getElementById("email").value.trim(),
    exam: document.getElementById("exam-name").value.trim(),
    practiceScore: Number(document.getElementById("practice-score").value),
    practiceScoreScreenshot: screenshotData,
    careerImpact: careerImpact.value.trim(),
    financialNeedConfirmed: document.getElementById("financial-need").checked
  };

  let captchaToken;
  if (PROTECTED_SUBMISSION_ENABLED) {
    const captchaResult = submissionCaptcha.consume();
    if (!captchaResult.ok) {
      formError.textContent = "Complete the security check before submitting.";
      formError.classList.remove("hidden");
      return;
    }
    captchaToken = captchaResult.token;
  }

  const submitButton = grantForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  try {
    if (PROTECTED_SUBMISSION_ENABLED) {
      await applicationApi.submitApplication(application, captchaToken, document.getElementById("company-website").value);
    } else {
      await backend.submitApplication(application);
    }
  } catch (error) {
    formError.textContent = PROTECTED_SUBMISSION_ENABLED
      ? submissionErrorMessage(error)
      : "Your application could not be submitted. Please try again later.";
    formError.classList.remove("hidden");
    return;
  } finally {
    if (PROTECTED_SUBMISSION_ENABLED) submissionCaptcha.reset();
    submitButton.disabled = false;
  }

  document.getElementById("success-title").textContent = "Application submitted";
  document.getElementById("success-message").textContent = "Thank you. Our team will review your application and email you with next steps.";
  grantForm.reset();
  submissionId = makeId();
  updateCareerImpactCount();
  successDialog.showModal();
  document.getElementById("close-success").focus();
});

document.getElementById("close-success").addEventListener("click", () => successDialog.close());
