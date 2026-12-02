/**
 * REQ-1193 — Hans, on the recorded call of 2026-11-28 (21:34–23:40; asked for by Raphael on
 * 2026-12-01): "I need a site map for our website. … Because right now Google and AI platforms
 * aren't finding us."
 *
 * static/sitemap.xml lists every public, indexable page and nothing else, and robots.txt lets
 * crawlers reach every page it lists. "Public, indexable" is read off the route tree: a page
 * route (not an API route, not `_app`/`_error`, not a dynamic `[param]` route) that no
 * `_middleware.ts` gates, that robots.txt does not disallow, that does not say `noindex`, and
 * that is not one of the few pages named below with the reason it has no place in a search
 * index. A new public page that is not in the sitemap fails here, and so does a sitemap path
 * with no route.
 */
import * as fs from "fs";
import * as path from "path";
import { SITE_ORIGIN } from "../../shared/quote-flow/site-meta";
import { COMPANY_PAGES } from "../../shared/site/company-pages";
import { LEGAL_LINKS } from "../../shared/legal/terms";

const ROOT = path.resolve(__dirname, "../..");
const ROUTES = path.join(ROOT, "front-end/routes");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** page routes that are reachable without a session but are not pages for a search index */
const NOT_INDEXABLE: Record<string, string> = {
  "/welcome": "the onboarding wizard: no session → 302 /",
  "/worker": "the worker's own app (pm_worker cookie / an owner's session)",
  "/roof": "a 302 to /tools/satellite, kept for old bookmarks",
  "/plan/pick": "a redirect after a plan pick (no session → /)",
  "/plan/return": "a redirect back from the card page (no session → /)",
  "/dev/money-input": "a dev harness, 404 on the real deploy",
  "/dev/search-select": "a dev harness, 404 on the real deploy",
};

interface PageRoute {
  /** URL path, e.g. "/", "/landing2", "/plan/pick" */
  url: string;
  file: string;
}

/** every page route file → its URL path, with whether a _middleware gates it */
function pageRoutes(): (PageRoute & { gated: boolean })[] {
  const out: (PageRoute & { gated: boolean })[] = [];
  const walk = (dir: string, gated: boolean) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const here = gated ||
      entries.some((e) => e.isFile() && e.name === "_middleware.ts");
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "api" && dir === ROUTES) continue;
        walk(p, here);
        continue;
      }
      if (!/\.tsx$/.test(e.name)) continue; // .ts handlers (landing-dict.js.ts, api) are no pages
      if (e.name.startsWith("_")) continue;
      const rel = path.relative(ROUTES, p).replace(/\.tsx$/, "");
      if (/\[/.test(rel)) continue; // dynamic: /q/[id], /sign/[token] …
      const url = "/" + rel.replace(/(^|\/)index$/, "");
      out.push({
        url: url === "/" ? "/" : url.replace(/\/$/, ""),
        file: p,
        gated: here,
      });
    }
  };
  walk(ROUTES, false);
  return out;
}

/** Google's robots.txt reading: the longest matching rule wins, Allow wins a tie; `$` anchors */
function robotsAllows(robots: string, url: string): boolean {
  const rules = robots.split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .map((l) => l.match(/^(Allow|Disallow):\s*(\S*)$/i))
    .filter((m): m is RegExpMatchArray => !!m && m[2] !== "")
    .map((m) => ({ allow: /^allow$/i.test(m[1]), rule: m[2] }));
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    const anchored = r.rule.endsWith("$");
    const body = anchored ? r.rule.slice(0, -1) : r.rule;
    const re = new RegExp(
      "^" + body.split("*").map((s) =>
        s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      ).join(".*") +
        (anchored ? "$" : ""),
    );
    if (!re.test(url)) continue;
    const len = r.rule.length;
    if (!best || len > best.len || (len === best.len && r.allow)) {
      best = { allow: r.allow, len };
    }
  }
  return best ? best.allow : true;
}

/** a route says noindex itself, or through the component it renders */
const saysNoindex = (file: string) =>
  /<meta\s+name="robots"\s+content="noindex"/.test(
    fs.readFileSync(file, "utf8"),
  );

function sitemapPaths(): string[] {
  const xml = read("front-end/static/sitemap.xml");
  return [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => {
    expect(m[1].startsWith(SITE_ORIGIN)).toBe(true);
    return m[1].slice(SITE_ORIGIN.length) || "/";
  });
}

describe("REQ-1193 the sitemap lists every public page, and only pages that exist", () => {
  const robots = read("front-end/static/robots.txt");
  const routes = pageRoutes();
  const indexable = routes
    .filter((r) => !r.gated)
    .filter((r) => robotsAllows(robots, r.url))
    .filter((r) => !saysNoindex(r.file))
    .filter((r) => !(r.url in NOT_INDEXABLE))
    .map((r) => r.url)
    .sort();

  test("REQ-1193 the robots reader reads robots.txt the way Google does", () => {
    expect(robotsAllows(robots, "/")).toBe(true);
    expect(robotsAllows(robots, "/contact")).toBe(true);
    expect(robotsAllows(robots, "/clients")).toBe(false);
    expect(robotsAllows(robots, "/q/abc")).toBe(false);
    expect(robotsAllows(robots, "/login")).toBe(false);
  });

  test("REQ-1193 every public, indexable page route is in the sitemap — and every sitemap path is one", () => {
    expect(sitemapPaths().sort()).toEqual(indexable);
  });

  test("REQ-1193 the sitemap names each page once, and includes the two new pages and the four policies", () => {
    const paths = sitemapPaths();
    expect(new Set(paths).size).toBe(paths.length);
    for (
      const p of [
        ...COMPANY_PAGES.map((c) => c.path),
        ...LEGAL_LINKS.map((l) => l.path),
      ]
    ) {
      expect([p, paths.includes(p)]).toEqual([p, true]);
    }
  });

  test("REQ-1193 robots.txt lets crawlers reach every page the sitemap lists, and names the new pages", () => {
    for (const p of sitemapPaths()) {
      expect([p, robotsAllows(robots, p)]).toEqual([p, true]);
    }
    for (const c of COMPANY_PAGES) {
      expect(robots).toMatch(new RegExp(`^Allow: ${c.path}$`, "m"));
    }
  });

  test("REQ-1193 the pages kept out of the index still exist (the list above names real routes)", () => {
    const urls = new Set(routes.map((r) => r.url));
    for (const u of Object.keys(NOT_INDEXABLE)) {
      expect([u, urls.has(u)]).toEqual([u, true]);
    }
  });
});
