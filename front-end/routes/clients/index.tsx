/**
 * REQ-1240 — `/customers` and its alias `/clients`: there is no board of cards. The page goes to a
 * customer's page — `?open=<id>` (the old card links), else the first customer of the left bar — or,
 * with `?new=1` or no customer on the account, draws the customer page's shell (the Customers context
 * in the left bar, the menu + scoped search + EN/ES top bar) around the home island: the customer
 * form, or the empty state.
 */
import { asset, Head } from "fresh/runtime";
import { define } from "../../utils.ts";
import { resolveSsrLang } from "../../lib/ssr-lang.ts";
import DocTitle from "../../components/DocTitle.tsx";
import SiteFooter from "../../components/SiteFooter.tsx";
import { type Lang, tFor } from "../../lib/i18n.ts";
import DashSidebar from "../../islands/DashSidebar.tsx";
import DashTopbar from "../../islands/DashTopbar.tsx";
import CustomersHome from "../../islands/CustomersHome.tsx";
import { getSessionId } from "../../lib/auth.ts";
import { customerHref, customersEntry } from "../../lib/customers-home.ts";
import { firstCustomer } from "../../lib/customers-ssr.ts";

const goTo = (href: string) =>
  new Response(null, { status: 302, headers: { Location: href } });

export default define.page(async function CustomersRoute(ctx) {
  const entry = customersEntry(ctx.url.searchParams);
  if (entry.kind === "page") return goTo(entry.href);
  let hasCustomers = true;
  if (entry.kind === "roster") {
    // one read however long the roster is (GET /clients/first). A roster that cannot be read draws
    // the home (its left bar says so) — never a broken redirect.
    // REQ-1240 REVISION: read in process — over HTTP it failed on production every time, and
    // Customers drew this home instead of opening the first customer
    const first = await firstCustomer(getSessionId(ctx.req));
    if (first?.id) return goTo(customerHref(first.id));
    hasCustomers = first === null;
  }
  const lang: Lang = resolveSsrLang(ctx) ?? "es";
  return (
    <>
      <Head>
        <DocTitle lang={lang} title={(l) => tFor(l, "clientsRoute.docTitle")} />
        <link
          key="css-dashboard"
          rel="stylesheet"
          href={asset("/dashboard.css")}
        />
        <link key="css-clients" rel="stylesheet" href={asset("/clients.css")} />
        <link
          key="css-search-select"
          rel="stylesheet"
          href={asset("/search-select.css")}
        />
        <link
          key="css-customer-workspace"
          rel="stylesheet"
          href={asset("/customer-workspace.css")}
        />
      </Head>
      <div class="app">
        <DashSidebar active="customers" />
        <main class="main">
          <DashTopbar minimal searchScope={{}} />
          <div class="content">
            <CustomersHome
              openNew={entry.kind === "new"}
              hasCustomers={hasCustomers}
            />
            <SiteFooter lang={lang} compact />
          </div>
        </main>
      </div>
    </>
  );
});
// the auth gate is each folder's own _middleware.ts (routes/clients, routes/customers)
