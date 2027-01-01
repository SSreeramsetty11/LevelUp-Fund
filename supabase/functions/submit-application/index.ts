const ALLOWED_ORIGIN = "https://levelupfund.us";
const EXPECTED_TURNSTILE_HOSTNAME = "levelupfund.us";
const EXPECTED_TURNSTILE_ACTION = "application_submit";
const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const MAX_BODY_BYTES = 720 * 1024;
const MAX_SCREENSHOT_BYTES = 500 * 1024;
const MAX_SCREENSHOT_DATA_LENGTH = 700_000;
const FETCH_TIMEOUT_MS = 7_000;
const RATE_LIMIT_RETRY_SECONDS = 15 * 60;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/;

function safeHeaders(origin = "") {
  const headers = new Headers({
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    "Referrer-Policy": "no-referrer",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin === ALLOWED_ORIGIN) {
    headers.set("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
    headers.set("Access-Control-Allow-Headers", "apikey, content-type");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Max-Age", "300");
  }
  return headers;
}

function jsonResponse(status, error, message, origin, extraHeaders = {}) {
  const headers = safeHeaders(origin);
  for (const [name, value] of Object.entries(extraHeaders)) headers.set(name, value);
  return new Response(JSON.stringify({ ok: status >= 200 && status < 300, ...(error ? { error } : {}), ...(message ? { message } : {}) }), {
    status,
    headers,
  });
}

function validationError(message) {
  const error = new Error(message);
  error.name = "ValidationError";
  return error;
}

function trimmedString(value, label, maxLength) {
  if (typeof value !== "string") throw validationError(`${label} is required.`);
  const result = value.trim();
  if (!result) throw validationError(`${label} is required.`);
  if (result.length > maxLength) throw validationError(`${label} is too long.`);
  return result;
}

function validScreenshot(value) {
  if (typeof value !== "string" || value.length > MAX_SCREENSHOT_DATA_LENGTH) {
    throw validationError("Upload a PNG, JPG, or WebP screenshot no larger than 500 KB.");
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw validationError("Upload a PNG, JPG, or WebP screenshot no larger than 500 KB.");

  let binary;
  try {
    binary = atob(match[2]);
  } catch {
    throw validationError("The screenshot data could not be read.");
  }
  if (!binary || binary.length > MAX_SCREENSHOT_BYTES) {
    throw validationError("The screenshot must be 500 KB or smaller.");
  }
  const byteAt = (index) => binary.charCodeAt(index);
  const isPng = binary.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => byteAt(index) === byte);
  const isJpeg = binary.length >= 3 && byteAt(0) === 0xff && byteAt(1) === 0xd8 && byteAt(2) === 0xff;
  const isWebp = binary.length >= 12 &&
    binary.slice(0, 4) === "RIFF" && binary.slice(8, 12) === "WEBP";
  if ((match[1] === "png" && !isPng) || (match[1] === "jpeg" && !isJpeg) || (match[1] === "webp" && !isWebp)) {
    throw validationError("The screenshot does not match its file format.");
  }
  return value;
}

/**
 * Validate only applicant-controlled fields and return the explicit database
 * allowlist. Review state and timestamps never come from the browser.
 */
export function validateApplicationPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw validationError("The application could not be read.");
  }

  const submissionKey = typeof payload.submissionKey === "string" ? payload.submissionKey.trim().toLowerCase() : "";
  if (!UUID_PATTERN.test(submissionKey)) throw validationError("Please reload the page and try again.");

  const captchaToken = typeof payload.captchaToken === "string" ? payload.captchaToken.trim() : "";
  if (!captchaToken) throw validationError("Please complete the security check.");
  if (captchaToken.length > 2048) throw validationError("Please complete the security check again.");

  const name = trimmedString(payload.name, "Full name", 120);
  const email = trimmedString(payload.email, "Email address", 254).toLowerCase();
  const atIndex = email.lastIndexOf("@");
  if (
    !EMAIL_PATTERN.test(email) ||
    atIndex < 1 ||
    email.indexOf("@") !== atIndex ||
    email.slice(0, atIndex).length > 64 ||
    email.slice(atIndex + 1).length > 253 ||
    email.startsWith(".") ||
    email.slice(0, atIndex).endsWith(".")
  ) {
    throw validationError("Enter a valid email address.");
  }

  const exam = trimmedString(payload.exam, "Certification exam choice", 160);
  const careerImpact = trimmedString(payload.careerImpact, "Career or education response", 2_000);
  if (careerImpact.split(/\s+/u).length > 200) {
    throw validationError("The career or education response must be 200 words or fewer.");
  }
  const practiceScore = payload.practiceScore;
  if (typeof practiceScore !== "number" || !Number.isFinite(practiceScore) || practiceScore < 85 || practiceScore > 100) {
    throw validationError("The practice test score must be between 85 and 100.");
  }
  const practiceScoreScreenshot = validScreenshot(payload.practiceScoreScreenshot);
  if (payload.financialNeedConfirmed !== true) {
    throw validationError("Confirm that you meet the financial-need and practice-score requirements.");
  }

  return {
    submissionKey,
    captchaToken,
    normalizedEmail: email,
    row: {
      submission_key: submissionKey,
      name,
      email,
      certification: exam,
      career_impact: careerImpact,
      practice_score: practiceScore,
      practice_score_screenshot: practiceScoreScreenshot,
      financial_need_confirmed: true,
    },
  };
}

function normalizeIp(candidate) {
  if (typeof candidate !== "string") return "";
  let value = candidate.trim();
  if (!value || value.length > 64 || value.includes("%")) return "";
  if (value.startsWith("[") && value.endsWith("]")) value = value.slice(1, -1);

  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) {
    const parts = value.split(".").map(Number);
    if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return "";
    return parts.join(".");
  }

  if (!value.includes(":") || !/^[0-9a-f:.]+$/i.test(value)) return "";
  try {
    const hostname = new URL(`http://[${value}]/`).hostname;
    return hostname.slice(1, -1).toLowerCase();
  } catch {
    return "";
  }
}

export function getClientIp(headers) {
  const cloudflareIp = normalizeIp(headers.get("cf-connecting-ip"));
  if (cloudflareIp) return cloudflareIp;
  const realIp = normalizeIp(headers.get("x-real-ip"));
  if (realIp) return realIp;
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded || forwarded.length > 512) return "";
  return normalizeIp(forwarded.split(",", 1)[0]);
}

export async function hmacIdentifier(secret, value) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(value)));
  return Array.from(signature, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function secretKeyFromEnvironment(getEnv) {
  const secretKeys = getEnv("SUPABASE_SECRET_KEYS");
  if (secretKeys) {
    try {
      const parsed = JSON.parse(secretKeys);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.default === "string" && parsed.default) return parsed.default;
      }
    } catch { /* Fall back to the legacy hosted service-role variable. */ }
  }
  return getEnv("SUPABASE_SERVICE_ROLE_KEY") || "";
}

export function readConfiguration(getEnv) {
  const supabaseUrl = (getEnv("SUPABASE_URL") || "").replace(/\/$/, "");
  const serviceKey = secretKeyFromEnvironment(getEnv);
  const turnstileSecret = getEnv("TURNSTILE_SECRET_KEY") || "";
  const rateLimitSecret = getEnv("RATE_LIMIT_SECRET") || "";
  let validSupabaseUrl = false;
  try {
    const parsed = new URL(supabaseUrl);
    validSupabaseUrl = parsed.protocol === "https:" && parsed.pathname === "/";
  } catch {
    validSupabaseUrl = false;
  }
  if (!validSupabaseUrl || !serviceKey || !turnstileSecret || rateLimitSecret.length < 32) return null;
  return { supabaseUrl, serviceKey, turnstileSecret, rateLimitSecret };
}

function serviceHeaders(serviceKey) {
  const headers = {
    apikey: serviceKey,
    "Content-Type": "application/json",
  };
  // Legacy service-role keys are JWTs. New sb_secret_ keys must not be sent as
  // Bearer tokens; their `apikey` header is sufficient for the data API.
  if (serviceKey.startsWith("eyJ")) headers.Authorization = `Bearer ${serviceKey}`;
  return headers;
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function verifyTurnstile({ token, remoteIp, submissionKey, config, fetchImpl }) {
  const form = new URLSearchParams({
    secret: config.turnstileSecret,
    response: token,
    remoteip: remoteIp,
    idempotency_key: submissionKey,
  });
  const response = await fetchWithTimeout(fetchImpl, TURNSTILE_VERIFY_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  if (!response.ok) throw new Error("Turnstile unavailable");
  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error("Turnstile response unreadable");
  }
  return Boolean(
    result &&
    result.success === true &&
    result.hostname === EXPECTED_TURNSTILE_HOSTNAME &&
    result.action === EXPECTED_TURNSTILE_ACTION
  );
}

export async function takeRateLimitSlot({ keyHash, kind, config, fetchImpl }) {
  const response = await fetchWithTimeout(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/rpc/levelup_take_submission_slot`,
    {
      method: "POST",
      headers: serviceHeaders(config.serviceKey),
      body: JSON.stringify({ p_key_hash: keyHash, p_kind: kind }),
    },
  );
  if (!response.ok) throw new Error("Rate limiter unavailable");
  let allowed;
  try {
    allowed = await response.json();
  } catch {
    throw new Error("Rate limiter response unreadable");
  }
  if (typeof allowed !== "boolean") throw new Error("Rate limiter response invalid");
  return allowed;
}

export async function insertApplication({ row, config, fetchImpl }) {
  const response = await fetchWithTimeout(
    fetchImpl,
    `${config.supabaseUrl}/rest/v1/levelup_applications?on_conflict=submission_key`,
    {
      method: "POST",
      headers: {
        ...serviceHeaders(config.serviceKey),
        Prefer: "resolution=ignore-duplicates,return=minimal",
      },
      body: JSON.stringify(row),
    },
  );
  if (!response.ok) throw new Error("Application insert failed");
}

// Automatic emails are optional: without RESEND_API_KEY nothing is sent. They
// contain no visitor-supplied text, so this form cannot be used to send someone
// else's words to a stranger, and no applicant details leave in team alerts.
const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const EMAIL_FROM = "The LevelUp Fund <hello@contact.levelupfund.us>";
const EMAIL_CONTACT = "hello@contact.levelupfund.us";
const EMAIL_ATTEMPTS = 3;

async function sendTemplate({ apiKey, to, template, variables, idempotencyKey, fetchImpl, wait }) {
  for (let attempt = 1; attempt <= EMAIL_ATTEMPTS; attempt += 1) {
    let status = 0;
    try {
      const response = await fetchWithTimeout(fetchImpl, RESEND_EMAILS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          from: EMAIL_FROM,
          to: [to],
          reply_to: EMAIL_CONTACT,
          template: { id: template, ...(variables ? { variables } : {}) },
        }),
      });
      if (response.ok) return true;
      status = response.status;
    } catch { /* Network errors and timeouts are retried below. */ }
    const retryable = status === 0 || status === 429 || status >= 500;
    if (!retryable || attempt === EMAIL_ATTEMPTS) {
      // Never log the recipient or the response body.
      console.error(`Email "${template}" was not sent (status ${status}).`);
      return false;
    }
    await wait(1_000 * attempt);
  }
  return false;
}

/** Send the receipt and the team alert. Never throws: the record is already saved. */
export async function sendNotifications({ email, submissionKey, getEnv, fetchImpl, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const apiKey = getEnv("RESEND_API_KEY") || "";
  if (!apiKey) return;
  const alertTo = getEnv("TEAM_ALERT_EMAIL") || EMAIL_CONTACT;
  await sendTemplate({ apiKey, to: email, template: "application-received", idempotencyKey: `application-received/${submissionKey}`, fetchImpl, wait });
  await sendTemplate({ apiKey, to: alertTo, template: "team-alert", variables: { KIND: "application" }, idempotencyKey: `team-alert/${submissionKey}`, fetchImpl, wait });
}

// Let the visitor's response return first; the platform keeps the work alive.
function runInBackground(task) {
  const settled = task.catch(() => console.error("Automatic emails failed."));
  if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(settled);
}

async function readBodyWithLimit(request, maximumBytes) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytesRead += value.byteLength;
      if (bytesRead > maximumBytes) {
        await reader.cancel();
        const error = new Error("Payload too large");
        error.name = "PayloadTooLargeError";
        throw error;
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function defaultEnvironmentReader(name) {
  return typeof Deno !== "undefined" ? (Deno.env.get(name) || "") : (globalThis.process?.env?.[name] || "");
}

/** Create an independently testable Edge Function handler. */
export function createHandler(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const getEnv = options.getEnv || defaultEnvironmentReader;
  const verifyCaptcha = options.verifyTurnstile || verifyTurnstile;
  const takeSlot = options.takeRateLimitSlot || takeRateLimitSlot;
  const insert = options.insertApplication || insertApplication;
  const notify = options.sendNotifications || sendNotifications;
  const background = options.runInBackground || runInBackground;

  return async function handleRequest(request) {
    const origin = request.headers.get("origin") || "";
    if (origin !== ALLOWED_ORIGIN) {
      return jsonResponse(403, "origin_not_allowed", "This request is not allowed.", origin);
    }
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: safeHeaders(origin) });
    }
    if (request.method !== "POST") {
      return jsonResponse(405, "method_not_allowed", "Only application submissions are accepted.", origin, { Allow: "POST, OPTIONS" });
    }

    const contentType = (request.headers.get("content-type") || "").toLowerCase();
    if (!/^application\/json(?:\s*;|$)/.test(contentType)) {
      return jsonResponse(415, "content_type_required", "Send the application as JSON.", origin);
    }
    const declaredLength = Number(request.headers.get("content-length") || 0);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
      return jsonResponse(413, "payload_too_large", "The application is too large to submit.", origin);
    }

    let payload;
    try {
      const bodyText = await readBodyWithLimit(request, MAX_BODY_BYTES);
      payload = JSON.parse(bodyText);
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("Invalid object");
    } catch (error) {
      if (error?.name === "PayloadTooLargeError") {
        return jsonResponse(413, "payload_too_large", "The application is too large to submit.", origin);
      }
      return jsonResponse(400, "invalid_request", "The application could not be read.", origin);
    }

    const config = readConfiguration(getEnv);
    if (!config) {
      return jsonResponse(503, "service_unavailable", "Applications are temporarily unavailable. Please try again later.", origin);
    }
    const remoteIp = getClientIp(request.headers);
    if (!remoteIp) {
      return jsonResponse(503, "service_unavailable", "Applications are temporarily unavailable. Please try again later.", origin);
    }

    let ipAllowed;
    try {
      const ipHash = await hmacIdentifier(config.rateLimitSecret, `ip:${remoteIp}`);
      ipAllowed = await takeSlot({ keyHash: ipHash, kind: "ip", config, fetchImpl });
    } catch {
      return jsonResponse(503, "service_unavailable", "Applications are temporarily unavailable. Please try again later.", origin);
    }
    if (!ipAllowed) {
      return jsonResponse(429, "rate_limited", "Too many attempts. Please wait before trying again.", origin, {
        "Retry-After": String(RATE_LIMIT_RETRY_SECONDS),
      });
    }

    // A hidden field that people never see. Bots that fill it receive the same
    // minimal success response, but no CAPTCHA call or database write occurs.
    if (payload.honeypot !== undefined && payload.honeypot !== null && String(payload.honeypot).trim()) {
      return jsonResponse(200, "", "Application received.", origin);
    }

    let validated;
    try {
      validated = validateApplicationPayload(payload);
    } catch (error) {
      const message = error?.name === "ValidationError" ? error.message : "Check the application and try again.";
      const code = /security check/i.test(message) ? "captcha_required" : "validation_failed";
      return jsonResponse(400, code, message, origin);
    }

    let captchaValid;
    try {
      captchaValid = await verifyCaptcha({
        token: validated.captchaToken,
        remoteIp,
        submissionKey: validated.submissionKey,
        config,
        fetchImpl,
      });
    } catch {
      return jsonResponse(503, "service_unavailable", "The security check is temporarily unavailable. Please try again.", origin);
    }
    if (!captchaValid) {
      return jsonResponse(400, "captcha_invalid", "Please complete the security check again.", origin);
    }

    let emailAllowed;
    try {
      const emailHash = await hmacIdentifier(config.rateLimitSecret, `email:${validated.normalizedEmail}`);
      emailAllowed = await takeSlot({ keyHash: emailHash, kind: "email", config, fetchImpl });
    } catch {
      return jsonResponse(503, "service_unavailable", "Applications are temporarily unavailable. Please try again later.", origin);
    }
    if (!emailAllowed) {
      return jsonResponse(429, "rate_limited", "Too many applications were submitted for this email address. Please try again later.", origin, {
        "Retry-After": "86400",
      });
    }

    try {
      await insert({ row: validated.row, config, fetchImpl });
    } catch {
      return jsonResponse(503, "service_unavailable", "The application could not be saved. Please try again later.", origin);
    }
    background(notify({ email: validated.normalizedEmail, submissionKey: validated.submissionKey, getEnv, fetchImpl }));
    return jsonResponse(200, "", "Application received.", origin);
  };
}

if (typeof Deno !== "undefined" && import.meta.main) {
  Deno.serve(createHandler());
}
