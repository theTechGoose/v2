/**
 * REQ-1190 / REQ-1191 / REQ-1192 — the two public pages about the company, in ONE place:
 * /about ("Sobre nosotros" / "About us") and /our-clients ("Nuestros clientes" / "Who we
 * serve"). Hans, on the recorded call of 2026-11-28: "if we don't have an about us, we need to
 * create an about us, and then like 'our clients' … you can put them into the footer so it's not
 * crowding up."
 *
 * The routes (front-end/routes/about.tsx, our-clients.tsx), the shared view
 * (front-end/components/CompanyPage.tsx), every public footer and the sitemap read this list,
 * so a path is spelled once. /clients is the signed-in app's customer list (and disallowed in
 * robots.txt), which is why the page is /our-clients. Pure data, no imports.
 */

export type CompanyPageId = "about" | "clients";

export interface CompanyPageEntry {
  readonly id: CompanyPageId;
  readonly path: string;
  /** the dictionary namespace of the page's words (lang/*.json) */
  readonly ns: "aboutPage" | "ourClientsPage";
}

/** in the order the footers show them */
export const COMPANY_PAGES: readonly CompanyPageEntry[] = [
  { id: "about", path: "/about", ns: "aboutPage" },
  { id: "clients", path: "/our-clients", ns: "ourClientsPage" },
];

export function companyPage(id: CompanyPageId): CompanyPageEntry {
  return COMPANY_PAGES.find((p) => p.id === id)!;
}

/** the other page — each links the other */
export function otherCompanyPage(id: CompanyPageId): CompanyPageEntry {
  return COMPANY_PAGES.find((p) => p.id !== id)!;
}

/** REQ-1191 — the trades /our-clients lists, in the brief's order; words in
 *  `ourClientsPage.trade.<id>` */
export const CLIENT_TRADES = [
  "hvac",
  "plumbing",
  "electrical",
  "mechanical",
  "framing",
  "painting",
  "landscaping",
  "cleaning",
  "roofing",
  "flooring",
  "remodeling",
  "other",
] as const;
export type ClientTrade = typeof CLIENT_TRADES[number];
