import { useEffect } from "preact/hooks";

/**
 * REQ-1230 — "they want to know if their customer viewed their … invoice". Mounted once on the
 * customer's invoice page: when the page is on screen in a real browser it tells the server
 * (POST /api/invoices/:id/opened), which records the open for the owner's Activity list. From
 * the browser on purpose: a mail scanner or a link preview that only fetches the HTML never
 * runs this, so it is not counted as the customer looking. Never for the business's own
 * session (`internal`: the owner previewing the link) — the server refuses that too.
 * Renders nothing; a failure is silent (the customer's page has nothing to do with it).
 */
export default function InvoiceOpenBeacon(
  { invoiceId, internal }: { invoiceId: string; internal?: boolean },
) {
  useEffect(() => {
    if (internal) return;
    fetch(`/api/invoices/${encodeURIComponent(invoiceId)}/opened`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      keepalive: true,
    }).then((r) => r.body?.cancel()).catch(() => {/* not the customer's problem */});
  }, [invoiceId, internal]);
  return null;
}
