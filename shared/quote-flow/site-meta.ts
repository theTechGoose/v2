/**
 * Canonical site identity for the public marketing pages.
 *
 * Both landing pages ("/" and "/landing") went out with a head carrying only
 * viewport/theme-color/manifest/icon/title/description: no Open Graph, no
 * Twitter card, no canonical. Every share of a paid-ad link — the comment
 * thread under the ad included — rendered as a bare URL with no title, no
 * blurb and no image, which is the cheapest reach a paid campaign can buy.
 *
 * The origin is fixed (not derived from the request) on purpose: canonical
 * and og:url must name the PRODUCTION page, not whatever host — preview
 * deploy, ngrok tunnel, localhost — happened to serve the bytes.
 */

import {
  BUSINESS_ADDRESS_PARTS,
  SUPPORT_EMAIL,
  SUPPORT_PHONE_E164,
} from "../legal/contact.ts";

/** Production origin. Must match static/sitemap.xml and static/robots.txt. */
export const SITE_ORIGIN = "https://documonster.com";

/** Brand name, as it should appear in og:site_name. */
const SITE_NAME = "DocuMonster";

/** The share card: static/og-card.png, 1200x630 (Facebook's large format). */
export const OG_IMAGE = {
  path: "/og-card.png",
  width: 1200,
  height: 630,
  alt: "DocuMonster",
} as const;

/** Absolute URL for a site-relative path ("/landing" → origin + path). */
export function absoluteUrl(path: string): string {
  return `${SITE_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;
}

/** OG locale tag for a UI language. */
export function ogLocale(lang: "en" | "es"): string {
  return lang === "es" ? "es_US" : "en_US";
}

export interface SocialMetaInput {
  /** Site-relative path of THIS page, e.g. "/" or "/landing". */
  path: string;
  title: string;
  description: string;
  lang: "en" | "es";
  /** REQ-1207 — the share image's own description, when the page has one (else the brand) */
  imageAlt?: string;
}

export interface MetaTag {
  /** Either an OG `property` or a Twitter/name-based `name`. */
  kind: "property" | "name";
  key: string;
  content: string;
}

/**
 * The full Open Graph + Twitter tag set for one marketing page, so "/" and
 * "/landing" cannot drift into having different social plumbing.
 */
export function socialMetaTags(input: SocialMetaInput): MetaTag[] {
  const url = absoluteUrl(input.path);
  const image = absoluteUrl(OG_IMAGE.path);
  const imageAlt = input.imageAlt?.trim() || OG_IMAGE.alt;
  return [
    { kind: "property", key: "og:type", content: "website" },
    { kind: "property", key: "og:site_name", content: SITE_NAME },
    { kind: "property", key: "og:title", content: input.title },
    { kind: "property", key: "og:description", content: input.description },
    { kind: "property", key: "og:url", content: url },
    { kind: "property", key: "og:image", content: image },
    {
      kind: "property",
      key: "og:image:width",
      content: String(OG_IMAGE.width),
    },
    {
      kind: "property",
      key: "og:image:height",
      content: String(OG_IMAGE.height),
    },
    { kind: "property", key: "og:image:alt", content: imageAlt },
    { kind: "property", key: "og:locale", content: ogLocale(input.lang) },
    {
      kind: "property",
      key: "og:locale:alternate",
      content: ogLocale(input.lang === "es" ? "en" : "es"),
    },
    { kind: "name", key: "twitter:card", content: "summary_large_image" },
    { kind: "name", key: "twitter:title", content: input.title },
    { kind: "name", key: "twitter:description", content: input.description },
    { kind: "name", key: "twitter:image", content: image },
    { kind: "name", key: "twitter:image:alt", content: imageAlt },
  ];
}

/**
 * REQ-1194 — the business as schema.org Organization structured data (JSON-LD), for the head of
 * "/" and /about. Hans: "right now Google and AI platforms aren't finding us." Every value comes
 * from a source the site already prints: the name, the origin, the logo every email loads
 * (static/logo.png), the support line, the team's inbox and the mailing address
 * (shared/legal/contact.ts), the legal name the Terms of Service carry; Spanish and English; the
 * United States. Nothing else — no founding date, no ratings, no counts.
 */
export function organizationJsonLd(): Record<string, unknown> {
  const a = BUSINESS_ADDRESS_PARTS;
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    legalName: "Paperwork Monster Inc.",
    url: `${SITE_ORIGIN}/`,
    logo: absoluteUrl("/logo.png"),
    email: SUPPORT_EMAIL,
    telephone: SUPPORT_PHONE_E164,
    knowsLanguage: ["es", "en"],
    areaServed: { "@type": "Country", name: "US" },
    address: {
      "@type": "PostalAddress",
      streetAddress: a.street,
      addressLocality: a.city,
      addressRegion: a.region,
      postalCode: a.postalCode,
      addressCountry: a.country,
    },
    contactPoint: [
      {
        "@type": "ContactPoint",
        telephone: SUPPORT_PHONE_E164,
        contactType: "customer support",
        email: SUPPORT_EMAIL,
        areaServed: "US",
        availableLanguage: ["es", "en"],
      },
    ],
  };
}

/**
 * REQ-1207 — Nobel's metadata structure ("meta data example.docx", 2026-12-07) ends with
 * "Structured data (JSON-LD) for rich search results". His example is an Article; a campaign's
 * landing page is not one, so it is said as what it is: a WebPage, in its language, about a
 * Service the business provides to businesses in the United States, in Spanish and English. The
 * name and the description are the page's own title and description; the provider is the
 * Organization "/" and /about already publish (REQ-1194). No price, no rating, no count: the page's
 * offer is words on the page, and nothing here says more than the page does.
 */
export function campaignPageJsonLd(input: {
  path: string;
  lang: "en" | "es";
  title: string;
  description: string;
  /** the service's own name, e.g. "Monster Assist" */
  service: string;
}): Record<string, unknown> {
  const url = absoluteUrl(input.path);
  const org = organizationJsonLd();
  const { "@context": _ctx, ...provider } = org;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: input.title,
        description: input.description,
        inLanguage: input.lang === "es" ? "es-US" : "en-US",
        isPartOf: {
          "@type": "WebSite",
          name: SITE_NAME,
          url: `${SITE_ORIGIN}/`,
        },
        primaryImageOfPage: absoluteUrl(OG_IMAGE.path),
        about: { "@id": `${url}#service` },
      },
      {
        "@type": "Service",
        "@id": `${url}#service`,
        name: input.service,
        serviceType:
          "Quote, contract and invoice preparation for trade and contracting businesses",
        description: input.description,
        url,
        areaServed: { "@type": "Country", name: "US" },
        availableLanguage: ["es", "en"],
        provider: { ...provider, "@id": `${SITE_ORIGIN}/#organization` },
      },
    ],
  };
}

/** The body of a `<script type="application/ld+json">`: JSON with every `<` escaped, so no
 *  value can close the script element early. */
export function jsonLdScriptBody(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
