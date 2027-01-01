// Sends an email an administrator wrote in the dashboard. Every database call
// uses the caller's own access token, so the existing admin allowlist and row
// policies decide who may send. The recipient always comes from the saved
// record, never from the browser.
const ALLOWED_ORIGIN = "https://levelupfund.us";
const MAX_BODY_BYTES = 64 * 1024;
const FETCH_TIMEOUT_MS = 7_000;
const RESEND_EMAILS_URL = "https://api.resend.com/emails";
const EMAIL_FROM = "The LevelUp Fund <hello@contact.levelupfund.us>";
const EMAIL_CONTACT = "hello@contact.levelupfund.us";
const EMAIL_ATTEMPTS = 2;
const PLACEHOLDER = "[Write your response here]";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL_PATTERN = /^[^\s@<>,;]+@[^\s@<>,;]+$/;
const TABLES = new Map([
  ["support", "levelup_support_requests"],
  ["application", "levelup_applications"],
]);

function responseHeaders(origin = "") {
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
    headers.set("Access-Control-Allow-Headers", "apikey, authorization, content-type");
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Max-Age", "300");
  }
  return headers;
}

function jsonResponse(status, error, origin) {
  const ok = status >= 200 && status < 300;
  return new Response(JSON.stringify({ ok, ...(error ? { error } : {}) }), { status, headers: responseHeaders(origin) });
}

/** Returns the cleaned message, or null when anything is missing or invalid. */
export function validateEmailPayload(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const { kind, recordId, messageId, subject, body } = payload;
  if (!TABLES.has(kind)) return null;
  if (typeof recordId !== "string" || !UUID_PATTERN.test(recordId)) return null;
  if (typeof messageId !== "string" || !UUID_PATTERN.test(messageId)) return null;
  if (typeof subject !== "string" || typeof body !== "string") return null;
  // A subject is one line: collapse line breaks and other control characters.
  const cleanSubject = subject.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  const cleanBody = body.trim();
  if (!cleanSubject || cleanSubject.length > 200) return null;
  if (!cleanBody || cleanBody.length > 10_000 || cleanBody.includes(PLACEHOLDER)) return null;
  return { kind, recordId: recordId.toLowerCase(), messageId: messageId.toLowerCase(), subject: cleanSubject, body: cleanBody };
}

async function fetchWithTimeout(fetchImpl, url, init) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try { return await fetchImpl(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timeout); }
}

async function readBodyWithLimit(request) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytesRead += value.byteLength;
    if (bytesRead > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Returns "sent", "failed" (nothing sent) or "unknown" (it may have been sent). */
async function sendEmail({ apiKey, to, message, fetchImpl, wait }) {
  let uncertain = false;
  for (let attempt = 1; attempt <= EMAIL_ATTEMPTS; attempt += 1) {
    let status = 0;
    try {
      const response = await fetchWithTimeout(fetchImpl, RESEND_EMAILS_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          // Pressing Send again after a timeout cannot deliver the same message twice.
          "Idempotency-Key": `admin-email/${message.messageId}`,
        },
        body: JSON.stringify({ from: EMAIL_FROM, to: [to], reply_to: EMAIL_CONTACT, subject: message.subject, text: message.body }),
      });
      if (response.ok) return "sent";
      status = response.status;
    } catch { /* Network errors and timeouts are retried below. */ }
    if (status === 0 || status >= 500) uncertain = true;
    const retryable = status === 0 || status === 429 || status >= 500;
    if (!retryable || attempt === EMAIL_ATTEMPTS) {
      // Never log the recipient, the message or the response body.
      console.error(`Admin email was not confirmed (status ${status}).`);
      break;
    }
    await wait(1_000);
  }
  return uncertain ? "unknown" : "failed";
}

function defaultEnvironmentReader(name) {
  return typeof Deno !== "undefined" ? (Deno.env.get(name) || "") : (globalThis.process?.env?.[name] || "");
}

export function createHandler(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const getEnv = options.getEnv || defaultEnvironmentReader;
  const wait = options.wait || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  return async function handleRequest(request) {
    const origin = request.headers.get("origin") || "";
    if (origin !== ALLOWED_ORIGIN) return jsonResponse(403, "origin_not_allowed", origin);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: responseHeaders(origin) });
    if (request.method !== "POST") return jsonResponse(405, "method_not_allowed", origin);
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") || "")) return jsonResponse(415, "content_type_required", origin);

    const authorization = request.headers.get("authorization") || "";
    const publishableKey = request.headers.get("apikey") || "";
    if (!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization) || !publishableKey) return jsonResponse(401, "sign_in_required", origin);

    const supabaseUrl = (getEnv("SUPABASE_URL") || "").replace(/\/$/, "");
    const apiKey = getEnv("RESEND_API_KEY") || "";
    if (!supabaseUrl.startsWith("https://") || !apiKey) return jsonResponse(503, "service_unavailable", origin);
    const callerHeaders = { apikey: publishableKey, Authorization: authorization, "Content-Type": "application/json" };

    try {
      const response = await fetchWithTimeout(fetchImpl, `${supabaseUrl}/rest/v1/rpc/levelup_is_admin`, { method: "POST", headers: callerHeaders, body: "{}" });
      if (response.status === 401 || response.status === 403) return jsonResponse(401, "sign_in_required", origin);
      if (!response.ok) return jsonResponse(503, "service_unavailable", origin);
      if (await response.json() !== true) return jsonResponse(403, "not_an_admin", origin);
    } catch { return jsonResponse(503, "service_unavailable", origin); }

    let message = null;
    try {
      const text = await readBodyWithLimit(request);
      if (text === null) return jsonResponse(413, "payload_too_large", origin);
      message = validateEmailPayload(JSON.parse(text));
    } catch { /* Unreadable JSON is rejected below. */ }
    if (!message) return jsonResponse(400, "validation_failed", origin);

    let to = "";
    try {
      const response = await fetchWithTimeout(fetchImpl, `${supabaseUrl}/rest/v1/${TABLES.get(message.kind)}?id=eq.${message.recordId}&select=email`, { headers: callerHeaders });
      if (!response.ok) return jsonResponse(503, "service_unavailable", origin);
      const rows = await response.json();
      if (!Array.isArray(rows) || rows.length !== 1) return jsonResponse(404, "record_not_found", origin);
      to = String(rows[0].email || "").trim();
    } catch { return jsonResponse(503, "service_unavailable", origin); }
    if (!EMAIL_PATTERN.test(to)) return jsonResponse(422, "recipient_invalid", origin);

    const outcome = await sendEmail({ apiKey, to, message, fetchImpl, wait });
    if (outcome === "sent") return jsonResponse(200, "", origin);
    return jsonResponse(502, outcome === "unknown" ? "send_unconfirmed" : "send_failed", origin);
  };
}

if (typeof Deno !== "undefined" && import.meta.main) {
  Deno.serve(createHandler());
}
