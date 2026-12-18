/**
 * REQ-1291 — found 2026-12-18 while proving REQ-1290 on production ("why would we do this and not
 * send the real phone number when we get it?" … "okay do that." — hashes only, never the text):
 * the code page's address, `/verify?phone=+1…`, holds the person's phone as text, and a tracker
 * sends the page's address with every hit (Meta's pixel `dl`, its gateway's `website_context`,
 * Google Analytics' `dl`). The same for the team's e-mail on `/verify-internal?email=…`.
 *
 * The pure half (shared/private-address): the script that runs first in the page's head takes the
 * value out of the address before any tag can read it and keeps it in a short first-party cookie
 * scoped to that page, and the server reads it back for a reload.
 */
import * as fs from "fs";
import * as path from "path";
import {
  heldAddressValue,
  PRIVATE_ADDRESS,
  PRIVATE_ADDRESS_TTL_S,
  privateAddressScript,
} from "../../shared/private-address/mod";

const ROOT = path.resolve(__dirname, "../..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

/** run the script on a stand-in page; what it did to the address and the cookie jar */
function visit(href: string) {
  const u = new URL(href);
  const replaced: string[] = [];
  const cookies: string[] = [];
  const location = {
    pathname: u.pathname,
    search: u.search,
    hash: u.hash,
    protocol: u.protocol,
    href,
  };
  const history = {
    state: { kept: true },
    replaceState: (state: unknown, _t: string, to: string) => {
      if (state !== history.state) throw new Error("the state was not kept");
      replaced.push(to);
    },
  };
  const document = {
    set cookie(v: string) {
      cookies.push(v);
    },
  };
  new Function("location", "history", "document", privateAddressScript())(
    location,
    history,
    document,
  );
  return { replaced, cookies };
}

describe("REQ-1291 a person's phone or e-mail is not in the address a tracker reads", () => {
  it("REQ-1291 the pages and what each holds: the code page a phone, the team's code page an e-mail — for half an hour", () => {
    expect(PRIVATE_ADDRESS).toEqual([
      { path: "/verify", param: "phone", cookie: "pm_vp" },
      { path: "/verify-internal", param: "email", cookie: "pm_ve" },
    ]);
    expect(PRIVATE_ADDRESS_TTL_S).toBe(1800);
  });

  it("REQ-1291 on the code page the phone leaves the address — everything else stays, in order — and is kept in a cookie only that page is sent", () => {
    const v = visit(
      "https://documonster.com/verify?phone=%2B15125550143&lang=es&from=signup&px=lead#top",
    );
    expect(v.replaced).toEqual(["/verify?lang=es&from=signup&px=lead#top"]);
    expect(v.cookies).toEqual([
      "pm_vp=%2B15125550143;path=/verify;max-age=1800;samesite=lax;secure",
    ]);
    // the phone anywhere in the query, and alone
    expect(
      visit("https://documonster.com/verify?lang=en&phone=%2B15125550143")
        .replaced,
    ).toEqual(["/verify?lang=en"]);
    expect(
      visit("https://documonster.com/verify?phone=%2B15125550143").replaced,
    ).toEqual(["/verify"]);
    // a dev box is not https: the cookie is not marked secure there
    expect(visit("http://127.0.0.1:5280/verify?phone=%2B15125550143").cookies)
      .toEqual(["pm_vp=%2B15125550143;path=/verify;max-age=1800;samesite=lax"]);
  });

  it("REQ-1291 the team's code page: the e-mail leaves the address the same way", () => {
    const v = visit(
      "https://documonster.com/verify-internal?email=hello%40documonster.example&demo=4",
    );
    expect(v.replaced).toEqual(["/verify-internal?demo=4"]);
    expect(v.cookies).toEqual([
      "pm_ve=hello%40documonster.example;path=/verify-internal;max-age=1800;samesite=lax;secure",
    ]);
  });

  it("REQ-1291 nothing is touched where there is nothing to take: the page reloaded without the value, and every other page — whatever its address says", () => {
    for (
      const href of [
        "https://documonster.com/verify?lang=es&px=lead",
        "https://documonster.com/verify",
        "https://documonster.com/landing4?phone=%2B15125550143",
        "https://documonster.com/contact?email=a%40b.example",
        "https://documonster.com/verify-internal?phone=%2B15125550143",
        "https://documonster.com/",
      ]
    ) {
      const v = visit(href);
      expect([href, v.replaced, v.cookies]).toEqual([href, [], []]);
    }
  });

  it("REQ-1291 a value a cookie cannot carry is still taken out of the address — it is just not kept", () => {
    const v = visit("https://documonster.com/verify?phone=1;evil=1&lang=es");
    expect(v.replaced).toEqual(["/verify?lang=es"]);
    expect(v.cookies).toEqual([]);
  });

  it("REQ-1291 the server reads the kept value back for a reload — decoded as the address would have been; junk, another page's cookie and an over-long value are nothing", () => {
    expect(heldAddressValue("pm_lang=es; pm_vp=%2B15125550143", "/verify"))
      .toBe("+15125550143");
    expect(
      heldAddressValue(
        "pm_ve=hello%40documonster.example",
        "/verify-internal",
      ),
    ).toBe("hello@documonster.example");
    for (
      const [cookie, page] of [
        [null, "/verify"],
        ["", "/verify"],
        ["pm_vp=", "/verify"],
        ["pm_vp=%E0%A4%A", "/verify"],
        ["xpm_vp=%2B15125550143", "/verify"],
        ["pm_ve=hello%40documonster.example", "/verify"],
        ["pm_vp=%2B15125550143", "/landing4"],
        [`pm_vp=${"1".repeat(400)}`, "/verify"],
      ] as const
    ) {
      expect([cookie, heldAddressValue(cookie, page)]).toEqual([
        cookie,
        undefined,
      ]);
    }
  });

  it("REQ-1291 the wiring: the script is the first thing the shell's head runs — before the page's context, the browser's id and every tag — and both code pages fall back to the kept value", () => {
    const app = read("front-end/routes/_app.tsx");
    expect(app).toMatch(/privateAddressScript\(\) \+/);
    expect(app.indexOf("privateAddressScript() +")).toBeLessThan(
      app.indexOf("pageContextScript({"),
    );
    expect(app.indexOf("privateAddressScript() +")).toBeLessThan(
      app.indexOf("<GoogleTagManager />"),
    );
    expect(read("front-end/routes/verify.tsx")).toMatch(
      /heldAddressValue\(ctx\.req\.headers\.get\("cookie"\), "\/verify"\)/,
    );
    expect(read("front-end/routes/verify-internal.tsx")).toMatch(
      /heldAddressValue\(ctx\.req\.headers\.get\("cookie"\), "\/verify-internal"\)/,
    );
  });
});
