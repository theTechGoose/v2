/**
 * REQ-1195 — Hans, on the recorded call of 2026-11-28 (21:34–23:40; asked for by Raphael on
 * 2026-12-01): "And then I need you to do some SEO related stuff … rename every image."
 *
 * The content photos and art on the public pages carry names that say what is in them (a
 * search engine reads the file name with the alt text), and a meaningful alt. Files whose URL
 * lives outside the page — the logos emails and PDFs load, the favicons, the app icons, the
 * share card — keep their names: an email already sent must still find them.
 */
import * as fs from "fs";
import * as path from "path";
import { execSync } from "child_process";

const ROOT = path.resolve(__dirname, "../..");
const STATIC = "front-end/static";
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.join(ROOT, rel));
const tracked = (rel: string) =>
  execSync(`git ls-files ${rel}`, { cwd: ROOT }).toString().trim() === rel;

/** old name → new name */
export const RENAMED: Record<string, string> = {
  "team-art.jpg": "documonster-equipo-art.jpg",
  "team-ben.jpg": "documonster-equipo-ben.jpg",
  "team-sergio.jpg": "documonster-equipo-sergio.jpg",
  "team-keren.jpg": "documonster-equipo-keren.jpg",
  "monster-paper.png": "documonster-monstruo-comiendo-papeleo.png",
  "ad-cumple.jpg": "familia-celebra-cumpleanos-de-la-abuela.jpg",
  "ad-domingo.jpg": "domingo-en-familia-carne-asada.jpg",
  "ad-sabado.jpg": "papa-ensena-a-su-hijo-a-andar-en-bici.jpg",
  "ad-graduacion.jpg": "abrazo-el-dia-de-la-graduacion.jpg",
};

/** URLs that live outside the page (emails, PDFs, the manifest, share cards) — never renamed */
const KEPT = [
  "logo.png",
  "logo-email.png",
  "logo-mono.png",
  "logo-monster.png",
  "logo-monster-card.png",
  "logo.svg",
  "favicon.ico",
  "favicon.png",
  "icon-192.png",
  "icon-512.png",
  "icon-maskable-512.png",
  "og-card.png",
];

/** every tracked text file that could name a static file (sources, tests, styles, manifests) */
function trackedTextFiles(): string[] {
  return execSync("git ls-files", { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 })
    .toString()
    .split("\n")
    .filter((f) => /\.(tsx?|jsx?|css|html|json|webmanifest|xml|txt)$/.test(f))
    .filter((f) => !/^(requirements|problems)\.md$/.test(f))
    .filter((f) => !f.startsWith("node_modules/"))
    .filter((f) => exists(f));
}

describe("REQ-1195 the content images have names that say what they show", () => {
  test("REQ-1195 each renamed file is tracked under its new name, and the old name is gone", () => {
    for (const [old, now] of Object.entries(RENAMED)) {
      expect([now, tracked(`${STATIC}/${now}`)]).toEqual([now, true]);
      expect([old, exists(`${STATIC}/${old}`)]).toEqual([old, false]);
    }
  });

  test("REQ-1195 no source, test, stylesheet or manifest names an old file", () => {
    const offenders: string[] = [];
    const olds = [
      ...Object.keys(RENAMED).map((o) =>
        new RegExp(`(^|[^\\w-])${o.replace(/[.]/g, "\\.")}`)
      ),
      // and the names built from an id: `/team-${who}.jpg`, `/ad-${ad}.jpg`, "img[src*='/ad-']"
      /\/team-\$\{/,
      /\/ad-\$\{/,
      /\/ad-'/,
    ];
    for (const f of trackedTextFiles()) {
      if (f === "jest/unit/seo-image-names.test.ts") continue;
      // the story names three old files to prove they are gone from the site (they answer 404)
      if (f === "e2e/company-pages/company-pages.e2e.test.ts") continue;
      const src = read(f);
      for (const re of olds) {
        if (re.test(src)) offenders.push(`${f}: ${re.source}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("REQ-1195 the files an email, a PDF, the manifest or a share card loads keep their names", () => {
    for (const f of KEPT) {
      expect([f, tracked(`${STATIC}/${f}`)]).toEqual([f, true]);
    }
  });

  test("REQ-1195 every <img> on the public pages has an alt; the photos of people have a meaningful one", () => {
    const files = [
      "front-end/routes/index.tsx",
      "front-end/routes/landing.tsx",
      "front-end/routes/landing2.tsx",
      "front-end/routes/landing3.tsx",
      "front-end/routes/landing4.tsx",
      "front-end/routes/landing5.tsx",
      "front-end/components/Landing3Sections.tsx",
      "front-end/components/CompanyPage.tsx",
    ];
    for (const f of files) {
      for (const m of read(f).matchAll(/<img\b[\s\S]*?\/>/g)) {
        const tag = m[0];
        expect([f, tag, /\balt=/.test(tag)]).toEqual([f, tag, true]);
        const photo = /src=\{(m\.img|f\.img|adPhoto\((ad|other)\)|p\.img)\}/
          .test(tag);
        if (photo) {
          expect([f, tag, /alt=""/.test(tag)]).toEqual([f, tag, false]);
        }
      }
    }
  });
});
