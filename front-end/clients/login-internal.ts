/**
 * HTTP client for /login-internal (REQ-050): the email counterpart of the
 * landing client's sendOtp. Backend: POST /auth/send-email-otp.
 */
import { api, type ApiOptions } from "../lib/api.ts";
import type { Lang } from "../lib/lang.ts";

interface SendEmailOtpInput {
  email: string;
  language?: Lang;
}

/** REQ-1181 — `demo`: the address is the shared demo account's; nothing was mailed, and the next
 *  screen asks for its fixed code of `codeLength` digits */
export interface SendEmailOtpResult {
  sent: true;
  demo?: boolean;
  codeLength?: number;
}

export const loginInternalClient = {
  /** POST /auth/send-email-otp — mail a code to the address on an existing
   *  account. Errors arrive as ApiError with the backend's `{ error }` body
   *  (invalid_email 400, account_closed 409, cooldown 429). */
  sendEmailOtp(
    input: SendEmailOtpInput,
    opts: ApiOptions = {},
  ): Promise<SendEmailOtpResult> {
    return api.post<SendEmailOtpResult>("/auth/send-email-otp", input, opts);
  },
};
