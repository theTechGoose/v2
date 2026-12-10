import { define } from "../utils.ts";
import CompanyPage from "../components/CompanyPage.tsx";
import { publicPageHandler } from "../lib/public-page.ts";

/** /our-clients — "Nuestros clientes" / "Who we serve" (REQ-1191): Hispanic owners of trade
 *  businesses in the United States and the trades they work in. Not /clients: that is the
 *  signed-in app's customer list. A public page like /contact: ?lang= wins and is kept, then the
 *  visitor's saved choice, then Spanish first. */
export const handler = publicPageHandler;

export default define.page<typeof handler>(function OurClients(ctx) {
  return (
    <CompanyPage
      id="clients"
      lang={ctx.data.lang}
      signedIn={ctx.data.signedIn}
      back={ctx.data.back}
    />
  );
});
