/**
 * REQ-1288 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Set up a
 * separate GTM: to track user engagement metrics independently from the primary landing page
 * conversion tracking."
 *
 * The site takes a second Tag Manager container beside the production one: name it in the
 * deploy's environment (`GTM_ENGAGEMENT_ID`) and every page loads both, on the one dataLayer —
 * Google's own way to run two containers on a page. Without the name nothing changes.
 */
import * as fs from "fs";
import * as path from "path";
import {
  FAKE_GTM_LOADER,
  gtmConfig,
  gtmEngagementConfig,
  gtmHeadScript,
  PROD_GTM_ID,
  REAL_GTM_LOADER,
} from "../../shared/google-tag-manager/gtm";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const REAL = { DENO_DEPLOY: "true" };

describe("REQ-1288 a second Tag Manager container, for engagement, beside the first", () => {
  it("REQ-1288 without GTM_ENGAGEMENT_ID there is no second container — on the real deploy or off it — and the first is what it was", () => {
    expect(gtmEngagementConfig(REAL)).toBeNull();
    expect(gtmEngagementConfig({})).toBeNull();
    expect(gtmEngagementConfig({ ...REAL, GTM_ENGAGEMENT_ID: "  " }))
      .toBeNull();
    expect(gtmConfig(REAL)).toEqual({
      mode: "real",
      id: PROD_GTM_ID,
      loader: REAL_GTM_LOADER,
    });
  });

  it("REQ-1288 with a container id it is a second container: Google's loader on the real deploy, the app's fake off it", () => {
    expect(
      gtmEngagementConfig({ ...REAL, GTM_ENGAGEMENT_ID: " GTM-ENGAGE01 " }),
    )
      .toEqual({ mode: "real", id: "GTM-ENGAGE01", loader: REAL_GTM_LOADER });
    expect(gtmEngagementConfig({ GTM_ENGAGEMENT_ID: "GTM-ENGAGE01" })).toEqual({
      mode: "fake",
      id: "GTM-ENGAGE01",
      loader: FAKE_GTM_LOADER,
    });
    // the first container is untouched by it
    expect(gtmConfig({ ...REAL, GTM_ENGAGEMENT_ID: "GTM-ENGAGE01" })?.id).toBe(
      PROD_GTM_ID,
    );
  });

  it("REQ-1288 what is not a container id is not listened to (it goes into an inline script), and neither is the first container named a second time", () => {
    for (
      const bad of [
        "GTM-XXXXXXX",
        "G-RN3H6L5263",
        "gtm-abc123",
        "GTM-ABC');alert(1)//",
        "GTM-",
        PROD_GTM_ID,
      ]
    ) {
      expect(gtmEngagementConfig({ ...REAL, GTM_ENGAGEMENT_ID: bad }))
        .toBeNull();
    }
    // …nor a test container that IS the first one on this deploy
    expect(
      gtmEngagementConfig({
        ...REAL,
        GTM_ID: "GTM-TEST0001",
        GTM_ENGAGEMENT_ID: "GTM-TEST0001",
      }),
    ).toBeNull();
  });

  it("REQ-1288 the second container's snippet is Google's own, on the same dataLayer, with its own id", () => {
    const cfg = gtmEngagementConfig({
      ...REAL,
      GTM_ENGAGEMENT_ID: "GTM-ENGAGE01",
    })!;
    const s = gtmHeadScript(cfg);
    expect(s).toContain(
      "(window,document,'script','dataLayer','GTM-ENGAGE01');",
    );
    expect(s).toContain(REAL_GTM_LOADER);
  });

  it("REQ-1288 the shell's component renders it after the first container's snippet, and its noscript frame after the first's; the environment names it", () => {
    const comp = read("front-end/components/GoogleTagManager.tsx");
    expect(comp).toMatch(
      /GTM_ENGAGEMENT_ID: Deno\.env\.get\("GTM_ENGAGEMENT_ID"\)/,
    );
    expect(comp).toMatch(/data-gtm-engagement=\{ENGAGEMENT\.mode\}/);
    expect(comp.indexOf("data-gtm={CONFIG.mode}")).toBeLessThan(
      comp.indexOf("data-gtm-engagement={ENGAGEMENT.mode}"),
    );
    expect(comp).toMatch(/gtmNoscriptSrc\(ENGAGEMENT\.id\)/);
  });
});
