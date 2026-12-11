/*
 * REQ-1239 — "Make the screen bigger so they can see the letters".
 * The app shell loads this file only for a person who chose Large or Larger in
 * Settings → Text size (and Settings loads it the moment such a size is picked).
 * It multiplies every letter size the page sets — in a stylesheet or on an
 * element — by --pm-text-scale. Only letters grow: boxes, maps, canvases and
 * click positions are untouched. Sizes relative to their parent (em, %) follow
 * on their own. The numbers match shared/text-size/mod.ts.
 */
(function () {
  const VAR = "--pm-text-scale";
  const SCALES = { normal: 1, large: 1.15, larger: 1.3 };
  const TAG_ID = "pm-text-scale";
  const doc = document;

  function sizeOnPage() {
    const meta = doc.querySelector('meta[name="pm-text-size"]');
    const v = meta && meta.getAttribute("content");
    return v && SCALES[v] ? v : "normal";
  }

  /** the value with the scale applied, or null when it is left alone */
  function scaled(value) {
    const v = String(value == null ? "" : value).trim();
    if (!v || v.indexOf(VAR) !== -1) return null;
    if (!/\dpx|var\(|clamp\(|min\(|max\(|calc\(/.test(v)) return null;
    return "calc(" + v + " * var(" + VAR + ", 1))";
  }

  function scaleStyle(style) {
    const size = scaled(style.getPropertyValue("font-size"));
    if (size) {
      style.setProperty(
        "font-size",
        size,
        style.getPropertyPriority("font-size"),
      );
    }
    const lh = String(style.getPropertyValue("line-height") || "").trim();
    if (/^[\d.]+px$/.test(lh)) {
      style.setProperty(
        "line-height",
        "calc(" + lh + " * var(" + VAR + ", 1))",
        style.getPropertyPriority("line-height"),
      );
    }
  }

  function scaleRule(rule) {
    if (rule.style) scaleStyle(rule.style);
    if (rule.cssRules) scaleRules(rule.cssRules);
  }

  function scaleRules(rules) {
    for (let i = 0; i < rules.length; i++) scaleRule(rules[i]);
  }

  // sheet → how many rules it had when it was read: a <style> the parser is still writing, or a
  // sheet still loading, is read again once its rules are there
  const seen = new WeakMap();
  function scaleSheet(sheet) {
    let rules = null;
    try {
      rules = sheet.cssRules;
    } catch (_) {
      return; // another site's sheet: not ours to read
    }
    if (!rules) return;
    const fresh = seen.get(sheet) !== rules.length;
    if (fresh) seen.set(sheet, rules.length);
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule.styleSheet) scaleSheet(rule.styleSheet); // @import: may load after its parent
      else if (fresh) scaleRule(rule);
    }
  }

  function scaleSheets() {
    const sheets = doc.styleSheets;
    for (let i = 0; i < sheets.length; i++) scaleSheet(sheets[i]);
  }

  /** sizes written on elements themselves (style="font-size:12px") */
  function scaleInline(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.style && root.getAttribute("style")) scaleStyle(root.style);
    const list = root.querySelectorAll(
      '[style*="font"],[style*="line-height"]',
    );
    for (let i = 0; i < list.length; i++) scaleStyle(list[i].style);
  }

  function apply(size) {
    const s = size && SCALES[size] ? size : sizeOnPage();
    let tag = doc.getElementById(TAG_ID);
    if (!tag) {
      tag = doc.createElement("style");
      tag.id = TAG_ID;
      doc.head.appendChild(tag);
    }
    tag.textContent = ":root{" + VAR + ":" + SCALES[s] + "}";
  }

  apply();
  scaleSheets();
  scaleInline(doc.documentElement);

  new MutationObserver(function (records) {
    let sheets = false;
    for (let i = 0; i < records.length; i++) {
      const rec = records[i];
      if (rec.type === "characterData") {
        // the text of a <style> rewritten in place (hydration does this): a fresh, unscaled sheet
        const holder = rec.target && rec.target.parentNode;
        if (holder && holder.tagName === "STYLE") sheets = true;
        continue;
      }
      if (rec.type === "attributes") {
        if (rec.target.style) scaleStyle(rec.target.style);
        continue;
      }
      // the text of a <style> arriving after the tag itself
      if (rec.target && rec.target.tagName === "STYLE") sheets = true;
      for (let j = 0; j < rec.addedNodes.length; j++) {
        const node = rec.addedNodes[j];
        if (node.nodeType !== 1) continue;
        if (node.tagName === "STYLE" || node.tagName === "LINK") sheets = true;
        else scaleInline(node);
      }
    }
    if (sheets) scaleSheets();
  }).observe(doc.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["style"],
  });

  // a stylesheet that finishes loading later (a page's own, an island's)
  doc.addEventListener("load", function (e) {
    if (e.target && e.target.tagName === "LINK") scaleSheets();
  }, true);
  doc.addEventListener("DOMContentLoaded", function () {
    scaleSheets();
    scaleInline(doc.documentElement);
  });
  globalThis.addEventListener("load", scaleSheets);

  globalThis.__pmTextSize = {
    apply: apply,
    scaled: scaled,
    scaleRules: scaleRules,
    scaleSheets: scaleSheets,
    SCALES: SCALES,
  };
})();
