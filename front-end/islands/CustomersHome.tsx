/**
 * REQ-1240 — the main screen of `/customers` when no customer's page can open: the account has no
 * customer yet (the empty state, with New customer), or the left bar's New customer was clicked
 * (`?new=1`: the customer form, in the new view). The customer the form makes opens on their own
 * page; closing the form goes back to the page it was opened from.
 */
import { useEffect, useState } from "preact/hooks";
import { langSignal, tFor } from "../lib/i18n.ts";
import CustomerFormDialog from "../components/CustomerForm.tsx";
import { CUSTOMERS_CHANGED } from "../components/CustomersNav.tsx";
import { customerHref, takeFlash } from "../lib/customers-home.ts";

export default function CustomersHome(
  { openNew, hasCustomers }: {
    /** `?new=1` — the form is open on arrival */
    openNew: boolean;
    /** false: the account has no customer (the empty state) */
    hasCustomers: boolean;
  },
) {
  const lang = langSignal.value;
  const [formOpen, setFormOpen] = useState(openNew);
  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => {
    setFlash(takeFlash());
  }, []);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(t);
  }, [flash]);

  function closeForm() {
    setFormOpen(false);
    if (!openNew) return;
    // opened from a customer's page (the left bar's New customer): back to it; else the first one
    const from = document.referrer;
    if (from && new URL(from).origin === globalThis.location.origin) {
      globalThis.history.back();
    } else globalThis.location.assign("/customers");
  }

  return (
    <div class="cws-empty" data-cy="customers-home">
      {hasCustomers
        ? (
          <>
            <h2>{tFor(lang, "customerWs.home.new.title")}</h2>
            <p>{tFor(lang, "customerWs.home.new.body")}</p>
          </>
        )
        : (
          <>
            <h2>{tFor(lang, "customerWs.home.empty.title")}</h2>
            <p>{tFor(lang, "customerWs.home.empty.body")}</p>
          </>
        )}
      <button
        type="button"
        class="cws-btn cws-btn--primary"
        data-cy="customers-home-new"
        onClick={() => setFormOpen(true)}
      >
        + {tFor(lang, "customerWs.nav.new")}
      </button>
      {formOpen && (
        <CustomerFormDialog
          mode="create"
          lang={lang}
          onSaved={(c) => {
            globalThis.dispatchEvent(new Event(CUSTOMERS_CHANGED));
            globalThis.location.assign(customerHref(c.id));
          }}
          onClose={closeForm}
        />
      )}
      {flash && (
        <div class="cws-toast" role="status" data-cy="cws-toast">{flash}</div>
      )}
    </div>
  );
}
