export class AdminEmailError extends Error {
  constructor(code) {
    super(code);
    this.name = "AdminEmailError";
    this.code = code;
  }
}

export function createAdminEmailApi({ supabaseUrl, publishableKey, getAccessToken, fetchImpl = (...args) => fetch(...args), timeoutMs = 35000 }) {
  const endpoint = `${supabaseUrl.replace(/\/$/, "")}/functions/v1/send-admin-email`;

  return async function sendAdminEmail({ kind, recordId, messageId, subject, body }) {
    const accessToken = await getAccessToken();
    if (!accessToken) throw new AdminEmailError("sign_in_required");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    let payload = null;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: publishableKey, Authorization: `Bearer ${accessToken}` },
        body: JSON.stringify({ kind, recordId, messageId, subject, body }),
        signal: controller.signal
      });
      payload = await response.json().catch(() => null);
    } catch {
      throw new AdminEmailError("send_unconfirmed");
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok || !payload || payload.ok !== true) {
      throw new AdminEmailError(payload && typeof payload.error === "string" ? payload.error : "send_unconfirmed");
    }
  };
}

export function adminEmailErrorMessage(error) {
  switch (error && error.code) {
    case "sign_in_required": return "Not sent. Your admin session has ended. Copy the draft, sign in again, and retry.";
    case "not_an_admin": return "Not sent. This account is not an administrator.";
    case "record_not_found": return "Not sent. This request was deleted.";
    case "recipient_invalid": return "Not sent. The saved email address is not valid.";
    case "validation_failed": case "payload_too_large": return "Not sent. Check that the message is complete and under 10,000 characters.";
    case "send_unconfirmed": return "We could not confirm that this was sent. Press Send email again without changing the text; it will not be delivered twice.";
    default: return "Not sent. Try again, or use Copy draft or Open Gmail.";
  }
}
