import { define } from "../utils.ts";
import LegalPage from "../components/LegalPage.tsx";
import { publicPageHandler } from "../lib/public-page.ts";

/** /refund-policy — the Refund & Cancellation Policy, its own page under the website's header (REQ-066),
 *  the October 6, 2026 text in the visitor's language (REQ-065). */
export const handler = publicPageHandler;

export default define.page<typeof handler>(function LegalRoute(ctx) {
  return (
    <LegalPage
      id="refunds"
      lang={ctx.data.lang}
      signedIn={ctx.data.signedIn}
      back={ctx.data.back}
    />
  );
});
