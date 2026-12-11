/**
 * REQ-1262 (part of REQ-1243: "need to be able to edit any object in this
 * application, payment, invoice, customer etc...") — the fields Edit invoice
 * was missing, in three blocks the detail panel places around its lines:
 * who it bills and where the work was (EditWho), the discount, tax and the
 * totals they give (EditMoney), and the dates, terms and how to pay
 * (EditDates). The values and the patch a save sends live in
 * `lib/invoice-edit-fields.ts`; this file is only the inputs.
 */
import type { Lang } from "../lib/i18n.ts";
import { tFor } from "../lib/i18n.ts";
import { fmtMoneyExact } from "../lib/format.ts";
import SearchSelect from "../islands/SearchSelect.tsx";
import {
  type InvoiceEditMore,
  pickEditCustomer,
  setEditIssued,
  setEditTerms,
} from "../lib/invoice-edit-fields.ts";
import { NET_DAYS_OPTIONS } from "../../shared/documents/invoice-form.ts";
import { formatPhoneInput } from "../../shared/quote-flow/format-helpers.ts";

export interface EditCustomer {
  id: string;
  name: string;
  number?: string;
  businessName?: string;
  email?: string;
  phoneNumber?: string;
  address?: string;
}

interface BlockProps {
  form: InvoiceEditMore;
  onChange: (next: InvoiceEditMore) => void;
  lang: Lang;
  disabled: boolean;
}

const label =
  "display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:var(--fg-muted,#6b7560);min-width:0";
const input =
  "width:100%;box-sizing:border-box;min-width:0;padding:8px 10px;border:1px solid var(--border,#d8dcd5);border-radius:8px;font:inherit;font-size:13.5px;font-weight:400;color:var(--fg)";
// two columns only when both fit, else one (REQ-482) — never off a phone
const pair =
  "display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px";
const title =
  "margin:4px 0 0;font-size:11px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--fg-muted,#6b7560)";
// amounts read like every other amount on the page: $3,590.00
const money = fmtMoneyExact;
const val = (e: Event) =>
  (e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement)
    .value;

/** Who the invoice bills (customer + bill-to) and where/when the work was. */
export function EditWho(
  { form, onChange, lang, disabled, customers }: BlockProps & {
    customers: EditCustomer[];
  },
) {
  const choices = customers.map((c) => {
    const text = c.number ? `${c.number} · ${c.name}` : c.name;
    const hint = c.address?.trim();
    return hint ? { id: c.id, label: text, hint } : { id: c.id, label: text };
  });
  const bill = (patch: Partial<InvoiceEditMore["billTo"]>) =>
    onChange({ ...form, billTo: { ...form.billTo, ...patch } });
  return (
    <div
      data-cy="invoice-edit-who"
      style="display:flex;flex-direction:column;gap:8px"
    >
      {/* a <div>, not a <label>: a label re-focuses the box on a row click (REQ-809) */}
      <div style={label}>
        <span>{tFor(lang, "invoicesPage.detail.customer")}</span>
        <div data-cy="invoice-edit-client" data-value={form.customerId}>
          <SearchSelect
            name="editCustomerId"
            options={choices}
            value={form.customerId}
            placeholder={tFor(lang, "invoicesPage.new.clientSearch")}
            disabled={disabled}
            onSelect={(o) => {
              const c = customers.find((x) => x.id === o.id);
              if (c) onChange(pickEditCustomer(form, c));
            }}
          />
        </div>
      </div>
      <div style={title}>{tFor(lang, "invoices.form.billTo")}</div>
      <div style={pair}>
        <label style={label}>
          {tFor(lang, "invoices.form.billName")}
          <input
            type="text"
            data-cy="invoice-edit-bill-name"
            value={form.billTo.name}
            disabled={disabled}
            onInput={(e) => bill({ name: val(e) })}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.billBusiness")}
          <input
            type="text"
            data-cy="invoice-edit-bill-business"
            value={form.billTo.businessName}
            disabled={disabled}
            onInput={(e) => bill({ businessName: val(e) })}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.billEmail")}
          <input
            type="email"
            data-cy="invoice-edit-bill-email"
            value={form.billTo.email}
            disabled={disabled}
            onInput={(e) => bill({ email: val(e) })}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.billPhone")}
          <input
            type="tel"
            data-cy="invoice-edit-bill-phone"
            value={formatPhoneInput(form.billTo.phoneNumber)}
            disabled={disabled}
            onInput={(e) => bill({ phoneNumber: val(e) })}
            style={input}
          />
        </label>
      </div>
      <label style={label}>
        {tFor(lang, "invoices.form.billAddress")}
        <input
          type="text"
          data-cy="invoice-edit-bill-address"
          value={form.billTo.address}
          disabled={disabled}
          onInput={(e) => bill({ address: val(e) })}
          style={input}
        />
      </label>
      <label style={label}>
        {tFor(lang, "invoices.form.serviceAddress")}
        <input
          type="text"
          data-cy="invoice-edit-service-address"
          value={form.serviceAddress}
          disabled={disabled}
          onInput={(e) => onChange({ ...form, serviceAddress: val(e) })}
          style={input}
        />
      </label>
      <div style={pair}>
        <label style={label}>
          {tFor(lang, "invoices.form.serviceFrom")}
          <input
            type="date"
            data-cy="invoice-edit-service-from"
            value={form.serviceFrom}
            disabled={disabled}
            onInput={(e) => onChange({ ...form, serviceFrom: val(e) })}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.serviceTo")}
          <input
            type="date"
            data-cy="invoice-edit-service-to"
            value={form.serviceTo}
            disabled={disabled}
            onInput={(e) => onChange({ ...form, serviceTo: val(e) })}
            style={input}
          />
        </label>
      </div>
    </div>
  );
}

/** Discount, its reason, the tax rate — and the totals they give. */
export function EditMoney(
  { form, onChange, lang, disabled, totals }: BlockProps & {
    totals: {
      subtotalCents: number;
      discountCents: number;
      taxCents: number;
      totalCents: number;
    };
  },
) {
  const row =
    "display:flex;justify-content:space-between;gap:12px;font-size:13px;color:var(--fg,#144852)";
  return (
    <div
      data-cy="invoice-edit-money"
      style="display:flex;flex-direction:column;gap:8px"
    >
      <div style={title}>{tFor(lang, "invoicesPage.detail.moreTitle")}</div>
      <div style={pair}>
        <label style={label}>
          {tFor(lang, "invoices.form.discount")}
          <input
            type="number"
            min="0"
            step="0.01"
            inputMode="decimal"
            data-cy="invoice-edit-discount"
            value={form.discount}
            disabled={disabled}
            onInput={(e) => onChange({ ...form, discount: val(e) })}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.discountReason")}
          <input
            type="text"
            data-cy="invoice-edit-discount-reason"
            value={form.discountReason}
            disabled={disabled}
            onInput={(e) => onChange({ ...form, discountReason: val(e) })}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.taxRate")}
          <input
            type="number"
            min="0"
            max="100"
            step="0.01"
            inputMode="decimal"
            data-cy="invoice-edit-tax"
            value={form.taxRate}
            disabled={disabled}
            onInput={(e) => onChange({ ...form, taxRate: val(e) })}
            style={input}
          />
        </label>
      </div>
      <div
        data-cy="invoice-edit-totals"
        style="display:flex;flex-direction:column;gap:3px;padding:8px 10px;border-radius:8px;background:#fff;border:1px solid var(--border,#d8dcd5)"
      >
        <div style={row}>
          <span>{tFor(lang, "invoices.form.subtotal")}</span>
          <span data-cy="invoice-edit-subtotal">
            {money(totals.subtotalCents)}
          </span>
        </div>
        {totals.discountCents > 0 && (
          <div style={row}>
            <span>{tFor(lang, "invoices.form.discount")}</span>
            <span data-cy="invoice-edit-discount-cents">
              −{money(totals.discountCents)}
            </span>
          </div>
        )}
        {totals.taxCents > 0 && (
          <div style={row}>
            <span>{tFor(lang, "invoices.form.tax")}</span>
            <span data-cy="invoice-edit-tax-cents">
              {money(totals.taxCents)}
            </span>
          </div>
        )}
        <div style={`${row};font-weight:800`}>
          <span>{tFor(lang, "invoices.form.total")}</span>
          <span data-cy="invoice-edit-total">{money(totals.totalCents)}</span>
        </div>
      </div>
    </div>
  );
}

/** Issue date, terms, due date, how to pay, and a scheduled invoice's send date. */
export function EditDates(
  { form, onChange, lang, disabled, scheduled }: BlockProps & {
    scheduled: boolean;
  },
) {
  return (
    <div
      data-cy="invoice-edit-dates"
      style="display:flex;flex-direction:column;gap:8px"
    >
      <div style={pair}>
        <label style={label}>
          {tFor(lang, "invoices.form.issueDate")}
          <input
            type="date"
            data-cy="invoice-edit-issued"
            value={form.issuedDate}
            disabled={disabled}
            onInput={(e) => onChange(setEditIssued(form, val(e)))}
            style={input}
          />
        </label>
        <label style={label}>
          {tFor(lang, "invoices.form.terms")}
          <select
            data-cy="invoice-edit-terms"
            value={form.customTerms ? "custom" : String(form.netDays)}
            disabled={disabled}
            onChange={(e) => onChange(setEditTerms(form, val(e)))}
            style={input}
          >
            {NET_DAYS_OPTIONS.map((n) => (
              <option key={n} value={String(n)}>
                {tFor(lang, `invoices.form.net${n}`)}
              </option>
            ))}
            <option value="custom">
              {tFor(lang, "invoices.form.netCustom")}
            </option>
          </select>
        </label>
        <label style={label}>
          {tFor(lang, "invoicesPage.new.dueDate")}
          <input
            type="date"
            data-cy="invoice-edit-due"
            value={form.dueDate}
            disabled={disabled}
            onInput={(e) =>
              onChange({ ...form, customTerms: true, dueDate: val(e) })}
            style={input}
          />
        </label>
        {scheduled && (
          <label style={label}>
            {tFor(lang, "invoicesPage.new.sendOn")}
            <input
              type="date"
              data-cy="invoice-edit-send-on"
              value={form.scheduledFor}
              disabled={disabled}
              onInput={(e) => onChange({ ...form, scheduledFor: val(e) })}
              style={input}
            />
          </label>
        )}
      </div>
      <label style={label}>
        {tFor(lang, "invoices.form.paymentInstructions")}
        <textarea
          rows={2}
          data-cy="invoice-edit-payment-instructions"
          placeholder={tFor(
            lang,
            "invoices.form.paymentInstructionsPlaceholder",
          )}
          value={form.paymentInstructions}
          disabled={disabled}
          onInput={(e) => onChange({ ...form, paymentInstructions: val(e) })}
          style={`${input};resize:vertical`}
        />
      </label>
    </div>
  );
}
