/**
 * REQ-1284 — the meeting notes of 2026-12-16: "Update the business domain in the Meta profile: to
 * documonster.com only." Meta verifies the domain by reading its tag out of the HOME page's <head>
 * as the server sends it — "Verification will fail if the meta-tag code is outside of the <head>
 * section or in a section loaded dynamically by JavaScript" — so the story reads the served HTML,
 * not the DOM.
 */
import { story } from "#shots";

const TAG =
  /<meta name="facebook-domain-verification" content="b0z9w1l2zk40imn39bb0otjk8z9lfe"\s*\/?>/;

Deno.test("REQ-1284: the home page's served <head> carries Meta's domain verification tag for documonster.com — and so does a landing page's", (t) =>
  story(t, async ({ expect, http }) => {
    for (const path of ["/", "/try-monster-assist"]) {
      const res = await http(path);
      const html = await res.text();
      const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));
      expect(
        res.status === 200 && head.length > 0,
        `${path}: answered ${res.status} with a head of ${head.length} characters`,
      );
      expect(
        TAG.test(head),
        `${path}: the tag is in the served <head> — ${
          (head.match(/<meta name="facebook[^>]*>/) ?? ["no such tag"])[0]
        }`,
      );
    }
  }));
