import { define } from "../utils.ts";
import CompanyPage from "../components/CompanyPage.tsx";
import { publicPageHandler } from "../lib/public-page.ts";

/** /about — "Sobre nosotros" / "About us" (REQ-1190): what DocuMonster is, who it is for, who
 *  answers and how to reach us. A public page like /contact and the legal pages: an explicit
 *  ?lang= wins and is kept, then the visitor's saved choice, then Spanish first. */
export const handler = publicPageHandler;

export default define.page<typeof handler>(function About(ctx) {
  return (
    <CompanyPage
      id="about"
      lang={ctx.data.lang}
      signedIn={ctx.data.signedIn}
      back={ctx.data.back}
    />
  );
});
