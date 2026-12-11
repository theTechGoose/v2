/**
 * REQ-1224 — Settings → "Tell workers about new assignments": the business's two switches, by text
 * and by email, stored on the business identity (`workerNotices`). Never set → both on. Shared by
 * the Settings card and the backend's digest, so both read the same default.
 */
export interface WorkerNotices {
  text: boolean;
  email: boolean;
}

/** the switches on an identity — each one on unless it is stored as `false` */
export function workerNoticesOf(
  identity: { workerNotices?: unknown } | null | undefined,
): WorkerNotices {
  const raw = identity?.workerNotices;
  const r = raw && typeof raw === "object"
    ? raw as { text?: unknown; email?: unknown }
    : {};
  return {
    text: typeof r.text === "boolean" ? r.text : true,
    email: typeof r.email === "boolean" ? r.email : true,
  };
}
