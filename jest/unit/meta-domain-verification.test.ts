/**
 * REQ-1284 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Update the
 * business domain in the Meta profile: to documonster.com only, replacing the legacy paperwork.com
 * domain." Meta only takes a domain as the business's once it is verified, and it verifies one by
 * reading a meta tag out of the home page's <head> (Business settings → Domains → "Add a meta-tag":
 * "Verification will fail if the meta-tag code is outside of the <head> section or in a section
 * loaded dynamically by JavaScript").
 */
import * as fs from "fs";
import * as path from "path";
import {
  META_DOMAIN_VERIFICATION,
  META_DOMAIN_VERIFICATION_NAME,
} from "../../shared/meta-pixel/domain-verification";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("REQ-1284 Meta's domain verification tag for documonster.com", () => {
  it("REQ-1284 the tag is the one Meta issued for documonster.com in the DocuMonster business", () => {
    expect(META_DOMAIN_VERIFICATION_NAME).toBe("facebook-domain-verification");
    expect(META_DOMAIN_VERIFICATION).toBe("b0z9w1l2zk40imn39bb0otjk8z9lfe");
  });

  it("REQ-1284 the app shell renders it in the <head> of every page, on the server (never by a script)", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(
      /import \{\s*META_DOMAIN_VERIFICATION,\s*META_DOMAIN_VERIFICATION_NAME,?\s*\} from "\.\.\/\.\.\/shared\/meta-pixel\/domain-verification\.ts"/,
    );
    const head = app.slice(app.indexOf("<head>"), app.indexOf("</head>"));
    expect(head).toMatch(
      /<meta\s+name=\{META_DOMAIN_VERIFICATION_NAME\}\s+content=\{META_DOMAIN_VERIFICATION\}\s*\/>/,
    );
  });
});
