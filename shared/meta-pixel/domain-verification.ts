/**
 * REQ-1284 — the DocuMonster / Nobel meeting notes of 2026-12-16, Raphael's own action: "Update the
 * business domain in the Meta profile: to documonster.com only, replacing the legacy paperwork.com
 * domain."
 *
 * A domain is the business's on Meta once Meta verified it, and the way it verifies one that a
 * site can do by itself is a meta tag in the home page's <head> (Business settings → Brand safety
 * and suitability → Domains → documonster.com → "Add a meta-tag": "Verification will fail if the
 * meta-tag code is outside of the <head> section or in a section loaded dynamically by
 * JavaScript"). The code is the one Meta issued for documonster.com (domain 4790489137894247) in
 * the DocuMonster business portfolio on 2026-12-18. It is public — every served page carries it —
 * so it lives here, as the pixel's id and the Tag Manager container's do. Pure.
 */
export const META_DOMAIN_VERIFICATION_NAME = "facebook-domain-verification";
export const META_DOMAIN_VERIFICATION = "b0z9w1l2zk40imn39bb0otjk8z9lfe";
