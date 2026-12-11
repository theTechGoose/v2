/**
 * REQ-625 — the ONE customer form. Every "new customer" entry point renders
 * these fields (the Clients page's Add client, the new invoice's "New
 * client", the assistant's customer step — that one in its own look via
 * `variant="asst"`), and the client sheet's Edit opens the same dialog
 * prefilled, saving through PUT /customers/:id.
 *
 * Fields: name, company / business name, phone, email, street, city, state,
 * zip, notes. The address parts are sent as parts; the backend composes the
 * one `address` string every other reader uses. Phone and email checks are
 * lenient (shared/customer-form). REQ-1220: under the phone and the email, an
 * "Add a second phone" / "Add a second email" control reveals a second field
 * (already open when the customer has one); the first stays the primary.
 *
 * Layout: inline styles only (a route <style> can die on hydration); the
 * paired rows use auto-fit grids so a 390px phone stacks them instead of
 * clipping.
 */
import { useState } from "preact/hooks";
import { clientsClient, type CustomerCard } from "../clients/clients.ts";
import AddressAutocomplete from "./AddressAutocomplete.tsx"; // REQ-599
import Backdrop from "./Backdrop.tsx"; // REQ-354
import CustomerLanguageSelect, {
  type CustomerLanguageValue,
  customerLanguageValue,
} from "./CustomerLanguageSelect.tsx"; // REQ-715
import { type Lang, tFor } from "../lib/i18n.ts";
import {
  CUSTOMER_SEGMENTS, // REQ-1267
  customerCreatePayload,
  customerEditPayload, // REQ-1267
  type CustomerExtras,
  customerExtrasFrom,
  customerFormErrorKey,
  type CustomerFormErrors,
  customerFormFrom,
  type CustomerFormValues,
  type CustomerLike,
  emptyCustomerExtras,
  emptyCustomerForm,
  formatPhoneLenient,
  validateCustomerForm,
} from "../../shared/customer-form/mod.ts";

export type { CustomerFormValues };

const LABEL =
  "display:flex;flex-direction:column;gap:5px;font-size:13px;font-weight:700;color:var(--fg-muted,#6b7560);min-width:0";
const INPUT =
  "padding:11px 13px;border:1px solid var(--border,#d8dcd5);border-radius:10px;font:inherit;font-size:15px;font-weight:400;color:var(--fg);width:100%;box-sizing:border-box;min-width:0;background:#fff";
const INPUT_BAD = `${INPUT};border-color:#c0504d`;
const ERR = "font-size:12px;font-weight:600;color:#a83b3b";
const PAIR =
  "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:12px";
const TRIO =
  "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,110px),1fr));gap:12px";
const SECTION =
  "margin:4px 0 -4px;font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--fg-muted,#6b7560)";

export function errorText(
  lang: Lang,
  errors: CustomerFormErrors,
  f: keyof CustomerFormErrors,
) {
  const e = errors[f];
  if (!e) return null;
  return tFor(lang, customerFormErrorKey(f, e)); // REQ-1220: one key rule
}

/** REQ-1267: a checkbox row (business, VIP) */
const CHECK =
  "display:flex;align-items:center;gap:8px;font-size:14px;font-weight:600;color:var(--fg);cursor:pointer;min-width:0";

/** REQ-1220: the "Add a second phone / email" control — a quiet text button */
const ADD2 =
  "justify-self:start;align-self:start;padding:2px 0;border:0;background:transparent;color:var(--brand-teal,#1f6f78);font:inherit;font-size:13px;font-weight:700;cursor:pointer;text-align:left";

/** REQ-599: a full suggested address ("1600 Congress Ave, Austin, TX 78701")
 *  splits into the form's parts; anything else is the street line as typed. */
export function addressParts(v: string): Partial<CustomerFormValues> {
  const m = /^(.+?),\s*([^,]+?),\s*([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/.exec(
    v.trim(),
  );
  return m
    ? { street: m[1], city: m[2], state: m[3].toUpperCase(), zip: m[4] }
    : { street: v };
}

interface FieldsProps {
  values: CustomerFormValues;
  onChange: (patch: Partial<CustomerFormValues>) => void;
  lang: Lang;
  disabled?: boolean;
  /** shown only once the user tried to save (or for the assistant, live) */
  errors?: CustomerFormErrors;
  /** "asst": the assistant's look — its own input class, placeholders, no labels */
  variant?: "default" | "asst";
  autoFocus?: boolean;
  /** placeholder text per field (the assistant keeps its own wording) */
  placeholders?: Partial<Record<keyof CustomerFormValues, string>>;
  /** only these fields (the assistant renders its own name / company /
   *  phone / email with their live checks, and these for the rest) */
  only?: readonly (keyof CustomerFormValues)[];
}

/** The fields alone — for forms that own their own submit (new invoice, assistant). */
export function CustomerFields(
  {
    values,
    onChange,
    lang,
    disabled,
    errors = {},
    variant = "default",
    autoFocus,
    placeholders = {},
    only,
  }: FieldsProps,
) {
  const asst = variant === "asst";
  const shows = (f: keyof CustomerFormValues) => !only || only.includes(f);
  const val = (e: Event) => (e.target as HTMLInputElement).value;
  // REQ-1220: a second phone / email field is open when the customer has one,
  // or once its "Add a second …" control is pressed (which focuses it)
  const [open2, setOpen2] = useState(() => ({
    phone2: !!(values.phone2 ?? "").trim(),
    email2: !!(values.email2 ?? "").trim(),
  }));
  const [focus2, setFocus2] = useState<"phone2" | "email2" | null>(null);
  const second = !asst && (shows("phone2") || shows("email2"));

  function field(
    f: keyof CustomerFormValues,
    cy: string,
    labelKey: string,
    opts: {
      type?: string;
      autoComplete?: string;
      placeholderKey?: string;
      bad?: string | null;
      focus?: boolean;
      required?: boolean;
    } = {},
  ) {
    const label = tFor(lang, labelKey);
    const raw = values[f] ?? "";
    const value = f === "phone" || f === "phone2"
      ? formatPhoneLenient(raw)
      : raw;
    const input = (
      <input
        type={opts.type ?? "text"}
        data-cy={cy}
        class={asst ? "cust-pick__search" : undefined}
        style={asst
          ? "min-width:0;width:100%;box-sizing:border-box"
          : opts.bad
          ? INPUT_BAD
          : INPUT}
        placeholder={placeholders[f] ??
          (asst
            ? label
            : opts.placeholderKey
            ? tFor(lang, opts.placeholderKey)
            : undefined)}
        aria-label={label}
        aria-invalid={opts.bad ? true : undefined}
        autoComplete={opts.autoComplete}
        autoFocus={opts.focus}
        required={opts.required}
        value={value}
        disabled={disabled}
        onInput={(e) =>
          onChange({ [f]: val(e) } as Partial<CustomerFormValues>)}
      />
    );
    if (asst) {
      return (
        <div style="display:flex;flex-direction:column;gap:3px;min-width:0">
          {input}
          {opts.bad && <span style={ERR}>{opts.bad}</span>}
        </div>
      );
    }
    return (
      <label style={LABEL}>
        {label}
        {input}
        {opts.bad && <span style={ERR} role="alert">{opts.bad}</span>}
      </label>
    );
  }

  const notesLabel = tFor(lang, "customerForm.notes");
  return (
    <div
      data-cy="customer-fields"
      style="display:flex;flex-direction:column;gap:12px;min-width:0"
    >
      {shows("name") && field("name", "cf-name", "customerForm.name", {
        autoComplete: "name",
        bad: errorText(lang, errors, "name"),
        focus: autoFocus,
        required: true,
      })}
      {shows("businessName") &&
        field("businessName", "cf-business", "customerForm.business", {
          autoComplete: "organization",
        })}
      {(shows("phone") || shows("email")) && (
        <div style={PAIR}>
          {shows("phone") && field("phone", "cf-phone", "customerForm.phone", {
            type: "tel",
            autoComplete: "tel",
            bad: errorText(lang, errors, "phone"),
          })}
          {shows("email") && field("email", "cf-email", "customerForm.email", {
            type: "email",
            autoComplete: "email",
            bad: errorText(lang, errors, "email"),
          })}
        </div>
      )}
      {
        /* REQ-1220: the second phone under the first, the second email under
          the first — each behind its own "Add a second …" until it is used */
      }
      {second && (
        <div style={PAIR} data-cy="cf-second-contact">
          {shows("phone2") && (open2.phone2
            ? field("phone2", "cf-phone2", "customerForm.phone2", {
              type: "tel",
              autoComplete: "tel",
              bad: errorText(lang, errors, "phone2"),
              focus: focus2 === "phone2",
            })
            : (
              <button
                type="button"
                data-cy="cf-add-phone2"
                style={ADD2}
                disabled={disabled}
                onClick={() => {
                  setOpen2((o) => ({ ...o, phone2: true }));
                  setFocus2("phone2");
                }}
              >
                + {tFor(lang, "customerForm.addPhone2")}
              </button>
            ))}
          {shows("email2") && (open2.email2
            ? field("email2", "cf-email2", "customerForm.email2", {
              type: "email",
              autoComplete: "email",
              bad: errorText(lang, errors, "email2"),
              focus: focus2 === "email2",
            })
            : (
              <button
                type="button"
                data-cy="cf-add-email2"
                style={ADD2}
                disabled={disabled}
                onClick={() => {
                  setOpen2((o) => ({ ...o, email2: true }));
                  setFocus2("email2");
                }}
              >
                + {tFor(lang, "customerForm.addEmail2")}
              </button>
            ))}
        </div>
      )}
      {!asst && shows("street") && (
        <div style={SECTION}>{tFor(lang, "customerForm.addressHeading")}</div>
      )}
      {!shows("street")
        ? null
        : asst
        ? field("street", "cf-street", "customerForm.street", {
          autoComplete: "address-line1",
        })
        : (
          /* REQ-599 (demo-loop cycle 4, m30) — the street line suggests real
            addresses; a picked "1600 Congress Ave, Austin, TX 78701" fills
            the parts (REQ-625) */
          <label style={LABEL}>
            {tFor(lang, "customerForm.street")}
            <AddressAutocomplete
              id="cf-street"
              data-cy="cf-street"
              label={tFor(lang, "customerForm.street")}
              useTypedLabel={tFor(lang, "welcome.address.useTyped")}
              lang={lang}
              value={values.street}
              onInput={(v) => onChange(addressParts(v))}
              inputStyle={`${INPUT};width:100%;box-sizing:border-box`}
            />
          </label>
        )}
      <div style={TRIO}>
        {field("city", "cf-city", "customerForm.city", {
          autoComplete: "address-level2",
        })}
        {field("state", "cf-state", "customerForm.state", {
          autoComplete: "address-level1",
        })}
        {field("zip", "cf-zip", "customerForm.zip", {
          autoComplete: "postal-code",
        })}
      </div>
      {!shows("notes") ? null : asst
        ? (
          <textarea
            data-cy="cf-notes"
            class="cust-pick__search"
            rows={2}
            style="min-width:0;width:100%;box-sizing:border-box;resize:vertical;font:inherit"
            placeholder={placeholders.notes ?? notesLabel}
            aria-label={notesLabel}
            value={values.notes}
            disabled={disabled}
            onInput={(e) =>
              onChange({ notes: (e.target as HTMLTextAreaElement).value })}
          />
        )
        : (
          <label style={LABEL}>
            {notesLabel}
            <textarea
              data-cy="cf-notes"
              rows={3}
              style={`${INPUT};resize:vertical`}
              placeholder={tFor(lang, "customerForm.notesPlaceholder")}
              value={values.notes}
              disabled={disabled}
              onInput={(e) =>
                onChange({ notes: (e.target as HTMLTextAreaElement).value })}
            />
          </label>
        )}
    </div>
  );
}

/** REQ-1267: a type's words (the board's own, kept) */
const SEGMENT_KEY: Record<(typeof CUSTOMER_SEGMENTS)[number], string> = {
  property_mgmt: "clientsDisplay.segment.propertyMgmt",
  homeowner: "clientsDisplay.segment.homeowner",
  small_biz: "clientsDisplay.segment.smallBiz",
  hoa: "clientsDisplay.segment.hoa",
};

interface DialogProps {
  mode: "create" | "edit";
  lang: Lang;
  /** the customer being edited (mode="edit") */
  customer?: (CustomerLike & { id: string }) | null;
  onSaved: (saved: CustomerCard) => void | Promise<void>;
  onClose: () => void;
}

/** The modal: title, the fields, one solid Save, a ghost Cancel. */
export default function CustomerFormDialog(
  { mode, lang, customer, onSaved, onClose }: DialogProps,
) {
  const [values, setValues] = useState<CustomerFormValues>(() =>
    mode === "edit" ? customerFormFrom(customer) : emptyCustomerForm()
  );
  // REQ-715 (demo-loop cycle 5, m31): the language the customer reads
  const [language, setLanguage] = useState<CustomerLanguageValue>(() =>
    mode === "edit"
      ? customerLanguageValue(
        (customer as { language?: string } | null | undefined)?.language,
      )
      : ""
  );
  // REQ-1267: the rest of what a customer can be created with — business, VIP, type
  const [extras, setExtras] = useState<CustomerExtras>(() =>
    mode === "edit" ? customerExtrasFrom(customer) : emptyCustomerExtras()
  );
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const errors = validateCustomerForm(values);
  const invalid = Object.keys(errors).length > 0;
  // REQ-300 (demo cycle 1, M20): a backdrop click never drops typed text —
  // it closes the dialog only while the draft is clean (Cancel still closes)
  const [start] = useState(() => JSON.stringify([values, language, extras]));
  const dirty = JSON.stringify([values, language, extras]) !== start;

  async function submit(e: Event) {
    e.preventDefault();
    setTried(true);
    if (invalid || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const saved = mode === "edit" && customer
        // REQ-1267: every field, the language too ("Not set" clears it)
        ? await clientsClient.update(
          customer.id,
          customerEditPayload(values, language, extras),
        )
        : await clientsClient.create(
          customerCreatePayload(values, language, extras),
        );
      await onSaved(saved);
    } catch (x) {
      setErr(
        x instanceof Error && x.message
          ? x.message
          : tFor(lang, "customerForm.err.save"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    // REQ-354/732/289 AMENDMENT (reconciled with develop on demo-fixes): the
    // New/Edit customer modal is develop's dialog now — on the shared <Backdrop>
    // (a dirty draft survives a stray click, REQ-300; Escape closes unless saving)
    <Backdrop
      data-cy="customer-form-backdrop"
      onClose={() => !busy && !dirty && onClose()}
      onEscape={() => !busy && onClose()}
      style="position:fixed;inset:0;background:rgba(20,40,45,0.45);display:flex;align-items:flex-start;justify-content:center;z-index:1100;padding:20px 12px;overflow-y:auto"
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-form-title"
        data-cy="customer-form"
        data-mode={mode}
        noValidate
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        style="background:#fff;border-radius:16px;padding:22px 20px;max-width:520px;width:100%;box-sizing:border-box;box-shadow:0 24px 64px rgba(20,72,82,0.22);display:flex;flex-direction:column;gap:14px;margin:auto 0"
      >
        <h2
          id="customer-form-title"
          style="margin:0;font-size:20px;font-weight:800;color:var(--fg,#144852)"
        >
          {mode === "edit"
            ? tFor(lang, "customerForm.titleEdit")
            : tFor(lang, "customerForm.titleNew")}
        </h2>
        <CustomerFields
          values={values}
          onChange={(p) => setValues((v) => ({ ...v, ...p }))}
          lang={lang}
          disabled={busy}
          errors={tried ? errors : {}}
          autoFocus
        />
        {/* REQ-715 (demo-loop cycle 5, m31): what every send to them is written in */}
        <label style={LABEL}>
          {tFor(lang, "customer.language.label")}
          <CustomerLanguageSelect
            lang={lang}
            value={language}
            onChange={setLanguage}
            disabled={busy}
            data-cy="cf-language"
            style={INPUT}
          />
        </label>
        {/* REQ-1267: the type, business and VIP — set at creation, editable after */}
        <label style={LABEL}>
          {tFor(lang, "customerForm.segment")}
          <select
            data-cy="cf-segment"
            style={INPUT}
            value={extras.segment}
            disabled={busy}
            onChange={(e) =>
              setExtras((x) => ({
                ...x,
                segment: (e.target as HTMLSelectElement)
                  .value as CustomerExtras["segment"],
              }))}
          >
            <option value="" selected={extras.segment === ""}>
              {tFor(lang, "customerForm.segmentUnset")}
            </option>
            {CUSTOMER_SEGMENTS.map((seg) => (
              <option key={seg} value={seg} selected={extras.segment === seg}>
                {tFor(lang, SEGMENT_KEY[seg])}
              </option>
            ))}
          </select>
        </label>
        <div style="display:flex;flex-wrap:wrap;gap:10px 20px">
          <label style={CHECK}>
            <input
              type="checkbox"
              data-cy="cf-business-flag"
              checked={extras.isBusiness}
              disabled={busy}
              onChange={(e) =>
                setExtras((x) => ({
                  ...x,
                  isBusiness: (e.target as HTMLInputElement).checked,
                }))}
            />
            {tFor(lang, "customerForm.isBusiness")}
          </label>
          <label style={CHECK}>
            <input
              type="checkbox"
              data-cy="cf-vip"
              checked={extras.vip}
              disabled={busy}
              onChange={(e) =>
                setExtras((x) => ({
                  ...x,
                  vip: (e.target as HTMLInputElement).checked,
                }))}
            />
            {tFor(lang, "customerForm.vip")}
          </label>
        </div>
        {err && (
          <p
            role="alert"
            data-cy="cf-error"
            style="margin:0;color:#a83b3b;font-size:13.5px;font-weight:600"
          >
            {err}
          </p>
        )}
        <div style="display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:4px">
          <button
            type="button"
            data-cy="cf-cancel"
            disabled={busy}
            onClick={onClose}
            style="padding:10px 16px;border:0;background:transparent;color:var(--fg-muted,#6b7560);font:inherit;font-weight:700;cursor:pointer;border-radius:10px"
          >
            {tFor(lang, "common.cancel")}
          </button>
          <button
            type="submit"
            data-cy="cf-save"
            disabled={busy || !values.name.trim()}
            style="padding:10px 20px;border:0;border-radius:10px;background:var(--brand-green,#519843);color:#fff;font:inherit;font-weight:800;cursor:pointer"
          >
            {busy
              ? "…"
              : mode === "edit"
              ? tFor(lang, "customerForm.saveChanges")
              : tFor(lang, "customerForm.save")}
          </button>
        </div>
      </form>
    </Backdrop>
  );
}

export { CustomerFormDialog };
