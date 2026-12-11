/**
 * REQ-1253 — Edit a hire: the six fields it was created with (first name, last name, phone,
 * email, department, start date), pre-filled; Save is PUT /hr/hires/:id. Picking another
 * department says what that does to the packet (front-end/lib/hr-hire-edit.ts deptChangeNote:
 * it follows the new department until the packet is complete; signed documents stay signed).
 * Used by the roster row (HrHiresPage) and the hire's file (HrHireDetailPage).
 */
import { useEffect, useState } from "preact/hooks";
import { type Department, type Hire, hrClient } from "../../clients/hr.ts";
import Backdrop from "../Backdrop.tsx";
import { friendlyHr } from "./bits.tsx";
import { PHONE_PLACEHOLDER } from "../../lib/field.ts";
import {
  deptChangeNote,
  type HireForm,
  hireForm,
  hirePayload,
  hireProblems,
} from "../../lib/hr-hire-edit.ts";
import { t } from "../../lib/i18n.ts";

export default function HireEditModal({ hire, onClose, onSaved }: {
  hire: Hire;
  onClose: () => void;
  onSaved: (h: Hire) => void;
}) {
  const [f, setF] = useState<HireForm>(hireForm(hire));
  const [depts, setDepts] = useState<Department[] | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    hrClient.departments().then(setDepts).catch(() => setDepts([]));
  }, []);

  const problems = hireProblems(f);
  const note = deptChangeNote(hire, f.departmentId);
  const set = (k: keyof HireForm) => (e: Event) =>
    setF({
      ...f,
      [k]: (e.currentTarget as HTMLInputElement | HTMLSelectElement).value,
    });
  const bad = (k: keyof HireForm) => tried && problems[k] ? "true" : undefined;

  async function save(e: Event) {
    e.preventDefault();
    setTried(true);
    setErr(null);
    if (Object.keys(problems).length) return;
    setBusy(true);
    try {
      onSaved(await hrClient.updateHire(hire.id, hirePayload(f)));
    } catch (e2) {
      setErr(friendlyHr(e2, "hr.new"));
      setBusy(false);
    }
  }

  // the hire's department stays pickable even if it is no longer listed
  const options = depts ?? [];
  const known = options.some((d) => d.id === hire.departmentId);

  return (
    <Backdrop
      class="modal-bg"
      onClose={() => !busy && onClose()}
      dirty={JSON.stringify(f) !== JSON.stringify(hireForm(hire))}
    >
      <form
        class="modal hr-edit"
        data-cy="hr-edit-form"
        onSubmit={save}
      >
        <h2>{t("hr.edit.title")}</h2>
        <div class="row">
          <label class="field">
            <span>{t("hr.new.first")}</span>
            <input
              value={f.first}
              data-cy="hr-edit-first"
              aria-invalid={bad("first")}
              onInput={set("first")}
            />
          </label>
          <label class="field">
            <span>{t("hr.new.last")}</span>
            <input
              value={f.last}
              data-cy="hr-edit-last"
              onInput={set("last")}
            />
          </label>
        </div>
        <div class="row">
          <label class="field">
            <span>{t("hr.new.phone")}</span>
            <input
              type="tel"
              value={f.phone}
              placeholder={PHONE_PLACEHOLDER}
              data-cy="hr-edit-phone"
              aria-invalid={bad("phone")}
              onInput={set("phone")}
            />
          </label>
          <label class="field">
            <span>{t("hr.new.email")}</span>
            <input
              type="email"
              value={f.email}
              data-cy="hr-edit-email"
              aria-invalid={bad("email")}
              onInput={set("email")}
            />
          </label>
        </div>
        <div class="row">
          <label class="field">
            <span>{t("hr.new.dept")}</span>
            <select
              value={f.departmentId}
              data-cy="hr-edit-dept"
              aria-invalid={bad("departmentId")}
              onChange={set("departmentId")}
            >
              {!known && (
                <option value={hire.departmentId}>{hire.departmentName}</option>
              )}
              {options.map((d) => (
                <option value={d.id} key={d.id}>{d.name}</option>
              ))}
            </select>
          </label>
          <label class="field">
            <span>{t("hr.new.start")}</span>
            <input
              type="date"
              value={f.startDate}
              data-cy="hr-edit-start"
              aria-invalid={bad("startDate")}
              onInput={set("startDate")}
            />
          </label>
        </div>
        {note && <p class="hint" data-cy="hr-edit-dept-note">{t(note)}</p>}
        {tried &&
          Object.values(problems).map((k) => (
            <p class="alert" role="alert" data-cy="hr-edit-err" key={k}>
              {t(k)}
            </p>
          ))}
        {err && <p class="alert" role="alert" data-cy="hr-edit-err">{err}</p>}
        <div class="modal__foot">
          <button
            type="button"
            class="btn btn--ghost"
            data-cy="hr-edit-cancel"
            disabled={busy}
            onClick={onClose}
          >
            {t("hr.common.cancel")}
          </button>
          <button
            type="submit"
            class="btn btn--pink"
            data-cy="hr-edit-save"
            disabled={busy}
          >
            {busy ? t("hr.edit.saving") : t("hr.edit.save")}
          </button>
        </div>
      </form>
    </Backdrop>
  );
}
