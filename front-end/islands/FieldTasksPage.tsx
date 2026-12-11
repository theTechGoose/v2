/**
 * REQ-143 — /field/tasks. The day's round, by worker.
 *
 * A date picker (default today, ◀ ▶ and Today) — the day materializes on read
 * (REQ-170, no Generate button) — the day's tasks as cards
 * grouped by worker · zone (check state, type, customer, address, the worker's
 * note, an inline price input and an office note — both save on blur/Enter),
 * a done/open summary, and the "unstaffed" list (subscriptions due that day
 * whose zone has no worker). A task already on an invoice (409 `invoiceId`)
 * gets a read-only price and a link to /invoices.
 *
 * REQ-163 a Delete with an inline confirm · REQ-164 "Add task": a one-off by
 * hand (customer search box, service, price, worker, address, day) · REQ-165
 * "Add service" on a card · REQ-166 a worker picker on the card.
 *
 * REQ-785 (demo-loop dv1-d11) — a job of several days: "Add task" takes a last
 * day and more workers; the job is ONE card on each of its days ("Day 2 of 3"),
 * "Edit dates" changes its days and crew, and one check marks it done.
 *
 * REQ-1248 — "Edit" on every card: ONE form with everything the task was made
 * with (customer, service, address, day(s), price, worker, crew, office note);
 * a repeat visit's task changes for that one visit. A task on an invoice says
 * why it is locked and links to "Edit the invoice".
 *
 * Ported from a2z/web/tareas.html (demo driver dropped).
 */
import { useEffect, useRef, useState } from "preact/hooks";
import {
  type CrewView,
  fieldClient,
  type FieldWorker,
  type GenerateResult,
  type TaskType,
  type TaskView,
} from "../clients/field.ts";
import { clientsClient } from "../clients/clients.ts";
import FieldHead from "../components/FieldHead.tsx";
import { ApiError } from "../lib/api.ts";
import { I, ICN } from "../lib/dash-icons.tsx";
import { daySummary } from "../lib/field-task-summary.ts";
import {
  crewChoices,
  endDateToSend,
  jobDayOf,
  jobDays,
  jobRange,
  jobSpanProblem,
} from "../lib/field-job.ts";
import { groupTasks, workerZoneLabel } from "../lib/field-task-groups.ts";
import {
  addedDaysNotice,
  dayList,
  taskDays,
  taskDaysProblem,
  withDay,
  withoutDay,
} from "../lib/field-task-days.ts"; // REQ-1233
import { cellDigits, inviteProblems, suggestPin } from "../lib/field-invite.ts"; // REQ-1238
import { workerError } from "../lib/field-worker-errors.ts"; // REQ-1238
import {
  invoiceEditHref,
  type TaskEditField,
  type TaskEditForm,
  taskEditForm,
  taskEditPayload,
  taskEditProblem,
} from "../lib/field-task-edit.ts"; // REQ-1248
import {
  addedNotice,
  addTaskProblem,
  addTaskServerProblem,
  centsOf,
  customerOptions,
  fmtDay,
  fmtMoneyExact,
  serviceHint,
  shiftIso,
  todayIso,
} from "../lib/field.ts";
import { langSignal, t } from "../lib/i18n.ts";
import SearchSelect from "./SearchSelect.tsx";
import { Icon } from "../components/ui/Icon.tsx";
import type { FieldTasksSeed } from "../lib/field-ssr.ts";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

interface Customer {
  id: string;
  name: string;
  address?: string;
}

function errMsg(e: unknown): string {
  if (e instanceof ApiError && e.body && typeof e.body === "object") {
    const b = e.body as { error?: unknown; message?: unknown };
    if (typeof b.error === "string") return b.error;
    if (typeof b.message === "string") return b.message;
  }
  return t("field.common.error");
}

/** the id of the invoice a 409 names, if any */
function invoiceIdOf(e: unknown): string | null {
  if (
    e instanceof ApiError && e.status === 409 && e.body &&
    typeof e.body === "object"
  ) {
    const b = e.body as {
      invoiceId?: unknown;
      detail?: { invoiceId?: unknown };
    };
    const id = b.invoiceId ?? b.detail?.invoiceId; // REQ-1248: the 409 names it in its detail
    if (typeof id === "string" && id) return id;
  }
  return null;
}

/** every customer, page after page (REQ-137 — the existing resource) */
async function loadAllCustomers(): Promise<Customer[]> {
  const out: Customer[] = [];
  let page = 1;
  for (;;) {
    const res = await clientsClient.list({ page, pageSize: 200 });
    for (const c of res.items) {
      out.push({ id: c.id, name: c.name, address: c.address });
    }
    if (page >= res.totalPages || res.items.length === 0) break;
    page++;
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

const isOpen = (x: TaskView) =>
  x.status !== "skipped" && x.status !== "deferred";

/** one price draft per task — committed on blur / Enter */
type Drafts = Record<string, string>;

interface AddForm {
  customerId: string;
  typeName: string;
  price: string;
  workerId: string;
  address: string;
  date: string;
  /** REQ-785 — the last day ("" = one day) and more workers */
  endDate: string;
  crewIds: string[];
  /** REQ-1233 — other, separate days of the same service: each its own task */
  moreDays: string[];
  /** the day in the More days box, not added yet (Save counts it) */
  pendingDay: string;
}

/** REQ-1248 — the open "Edit" form of one card */
interface EditState {
  taskId: string;
  form: TaskEditForm;
  bad: TaskEditField | null;
  err: string | null;
}

/** REQ-785 — the open "Edit dates" form of one card */
interface DatesForm {
  taskId: string;
  first: string;
  last: string;
  crewIds: string[];
  err: string | null;
}

/**
 * REQ-1233 — "More days" of the Add task form: the same service on other, separate days (mowing
 * on three different days). A day is picked in the box and added to the list; each day of the
 * list, and the form's first day, is its own task.
 */
function MoreDays(
  { first, more, pending, lang, bad, onChange }: {
    first: string;
    more: string[];
    pending: string;
    lang: "en" | "es";
    bad: boolean;
    onChange: (more: string[], pending: string) => void;
  },
) {
  const days = taskDays(first, more, pending);
  return (
    <div class="field" data-cy="tk-add-days" style="min-width:0">
      <label for="tk-add-more-date">{t("field.tk.moreDays")}</label>
      <span class="more-days__pick">
        <input
          type="date"
          id="tk-add-more-date"
          data-cy="tk-add-more-date"
          value={pending}
          aria-invalid={bad || undefined}
          onChange={(e) =>
            onChange(more, (e.currentTarget as HTMLInputElement).value)}
        />
        <button
          type="button"
          class="btn btn--ghost btn--sm"
          data-cy="tk-add-more"
          disabled={!pending}
          onClick={() => onChange(withDay(more, pending), "")}
        >
          <I d={ICN.plus} size={12} /> {t("field.tk.moreDaysAdd")}
        </button>
      </span>
      {more.length > 0 && (
        <span class="more-days__list">
          {more.map((d) => (
            <span
              class="more-days__day"
              key={d}
              data-cy="tk-add-day"
              data-day={d}
            >
              {fmtDay(d, lang)}
              <button
                type="button"
                data-cy="tk-add-day-remove"
                aria-label={t("field.tk.moreDaysRemove", {
                  day: fmtDay(d, lang),
                })}
                title={t("field.tk.moreDaysRemove", { day: fmtDay(d, lang) })}
                onClick={() => onChange(withoutDay(more, d), pending)}
              >
                <I d={ICN.x} size={12} />
              </button>
            </span>
          ))}
        </span>
      )}
      <span class="hint" data-cy="tk-add-days-count">
        {days.length > 1
          ? t("field.tk.moreDaysCount", {
            n: days.length,
            days: dayList(days, lang),
          })
          : t("field.tk.moreDaysHint")}
      </span>
    </div>
  );
}

/** REQ-785 — a checkbox list of workers: tick to add one to the job, untick to take them off */
function CrewPicks(
  { workers, picked, onChange, cy }: {
    workers: FieldWorker[];
    picked: string[];
    onChange: (ids: string[]) => void;
    cy: string;
  },
) {
  if (!workers.length) return null;
  return (
    <fieldset
      class="field"
      data-cy={cy}
      style="border:0;padding:0;margin:0;min-width:0"
    >
      <legend style="padding:0;margin-bottom:4px">{t("field.tk.crew")}</legend>
      <span style="display:flex;gap:12px;flex-wrap:wrap">
        {workers.map((w) => (
          <label
            key={w.id}
            style="display:inline-flex;align-items:center;gap:6px;font-weight:600;min-height:32px"
          >
            <input
              type="checkbox"
              data-cy={`${cy}-pick`}
              value={w.id}
              checked={picked.includes(w.id)}
              onChange={(e) => {
                const on = (e.currentTarget as HTMLInputElement).checked;
                onChange(
                  on
                    ? [...picked.filter((id) => id !== w.id), w.id]
                    : picked.filter((id) => id !== w.id),
                );
              }}
            />
            {w.name}
          </label>
        ))}
      </span>
    </fieldset>
  );
}

const INPUT =
  "padding:8px 10px;border:1px solid var(--border);border-radius:8px;font:inherit;font-size:13px";

/** REQ-730 (demo c2-p13-p) — `seed`: the day read by the route on the SSR side; used when it is the browser's day too */
export default function FieldTasksPage(
  { seed }: { seed?: FieldTasksSeed | null } = {},
) {
  const lang = langSignal.value;
  const [date, setDate] = useState<string>(() => todayIso());
  // the server's day can differ from the browser's: then the seed is not this page's day
  const [day] = useState(() => seed && seed.date === date ? seed : null);
  const [tasks, setTasks] = useState<TaskView[]>(day?.tasks ?? []);
  const [skipped, setSkipped] = useState<GenerateResult["skipped"]>(
    day?.skipped ?? [],
  );
  const [loading, setLoading] = useState(!day);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState("");
  const [busy, setBusy] = useState(false);
  const [priceDraft, setPriceDraft] = useState<Drafts>({});
  const [noteDraft, setNoteDraft] = useState<Drafts>({});
  const [saving, setSaving] = useState<string | null>(null);
  // REQ-164..166 — what the forms pick from
  const [workers, setWorkers] = useState<FieldWorker[]>(seed?.workers ?? []);
  // REQ-521 — the empty-roster hint waits for the real list, never flashes on load
  const [workersLoaded, setWorkersLoaded] = useState(!!seed?.workers);
  /** REQ-841/842 — the crews, for "Move all to…" */
  const [crews, setCrews] = useState<CrewView[]>([]);
  const [types, setTypes] = useState<TaskType[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [add, setAdd] = useState<AddForm | null>(null);
  const [addErr, setAddErr] = useState<string | null>(null);
  // REQ-1238 — "Invite a worker" inside Add task: the box, and what came of it
  const [invite, setInvite] = useState<
    {
      name: string;
      phone: string;
      pin: string;
      busy: boolean;
      tried: boolean;
      err: string | null;
    } | null
  >(null);
  const [invited, setInvited] = useState<
    { name: string; texted: boolean; shareText?: string } | null
  >(null);
  const addOpen = add !== null;
  useEffect(() => {
    if (!addOpen) {
      setInvite(null);
      setInvited(null);
    }
  }, [addOpen]);
  /** REQ-1238 — add the worker (they are texted the link and the PIN) and pick them for this task */
  async function sendInvite() {
    if (!invite || invite.busy) return;
    if (Object.keys(inviteProblems(invite)).length > 0) {
      setInvite({ ...invite, tried: true, err: null });
      return;
    }
    setInvite({ ...invite, busy: true, err: null });
    try {
      const made = await fieldClient.createWorker({
        name: invite.name.trim(),
        phoneNumber: cellDigits(invite.phone),
        pin: invite.pin,
        role: "worker",
      });
      setWorkers((ws) => [...ws.filter((w) => w.id !== made.id), made]);
      setWorkersLoaded(true);
      setAdd((f) =>
        f && {
          ...f,
          workerId: made.id,
          crewIds: f.crewIds.filter((id) => id !== made.id),
        }
      );
      setInvited({
        name: made.name,
        texted: made.texted === true,
        shareText: made.shareText,
      });
      setInvite(null);
    } catch (err) {
      const w = workerError(err, langSignal.value);
      setInvite((v) => v && { ...v, busy: false, err: t(w.key, w.vars) });
    }
  }
  // REQ-283 — the field the last Save found missing, marked aria-invalid
  const [addBad, setAddBad] = useState<
    "customer" | "type" | "price" | "worker" | "end" | "days" | null
  >(null);
  // REQ-1233 — more days picked (or one typed in the box): each day its own task, no last day
  const separateDays = !!add &&
    taskDays(add.date, add.moreDays, add.pendingDay).length > 1;
  const [service, setService] = useState<
    { taskId: string; typeName: string; price: string } | null
  >(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // REQ-785 — the card whose days (and crew) are being edited
  const [dates, setDates] = useState<DatesForm | null>(null);
  // REQ-1248 — the card whose Edit form is open
  const [edit, setEdit] = useState<EditState | null>(null);
  const lastPick = useRef<string | null>(null);

  async function load(d: string) {
    setLoading(true);
    try {
      // REQ-170 — the day materializes on read; the unstaffed list rides along
      const [rows, un] = await Promise.all([
        fieldClient.tasks(d),
        fieldClient.unstaffed(d).catch(() => []),
      ]);
      setTasks(rows);
      setSkipped(un);
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }

  // REQ-730 — the seeded day is already on screen: skip only that first read
  const seededDay = useRef(day?.date ?? null);
  useEffect(() => {
    if (seededDay.current === date) {
      seededDay.current = null;
      return;
    }
    load(date);
  }, [date]);

  useEffect(() => {
    let alive = true;
    fieldClient.workers().then((w) => {
      if (!alive) return;
      setWorkers(w);
      setWorkersLoaded(true);
    }).catch(() => {});
    fieldClient.taskTypes().then((x) => alive && setTypes(x)).catch(() => {});
    fieldClient.crews().then((c) => alive && setCrews(c)).catch(() => {});
    loadAllCustomers().then((c) => alive && setCustomers(c)).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  function go(d: string) {
    if (!ISO.test(d) || d === date) return;
    setFlash("");
    setSkipped([]);
    setPriceDraft({});
    setNoteDraft({});
    setDates(null);
    setEdit(null);
    setDate(d);
  }

  function replace(next: TaskView) {
    setTasks((rows) => rows.map((x) => (x.id === next.id ? next : x)));
  }

  async function save(
    task: TaskView,
    patch: {
      adminNote?: string;
      priceCents?: number;
      status?: "complete" | "assigned";
      workerId?: string;
    },
  ) {
    setSaving(task.id);
    setError(null);
    try {
      const next = await fieldClient.updateTask(task.id, patch);
      replace(next);
      setFlash(
        patch.workerId
          ? t("field.tk.moved", { name: next.workerName })
          : t("field.tk.saved"),
      );
    } catch (e) {
      const inv = invoiceIdOf(e);
      if (inv) {
        // already on an invoice — lock the price locally and point at the invoice
        replace({ ...task, invoiceId: inv });
      } else {
        setError(errMsg(e));
      }
    } finally {
      setSaving(null);
    }
  }

  // REQ-163 — the confirmed delete
  async function remove(task: TaskView) {
    setSaving(task.id);
    setError(null);
    try {
      await fieldClient.deleteTask(task.id);
      setTasks((rows) => rows.filter((x) => x.id !== task.id));
      setFlash(t("field.tk.deleted"));
    } catch (e) {
      const inv = invoiceIdOf(e);
      if (inv) replace({ ...task, invoiceId: inv });
      else setError(errMsg(e));
    } finally {
      setConfirmDelete(null);
      setSaving(null);
    }
  }

  // REQ-164 — the one-off form
  function openAdd() {
    setAddErr(null);
    setAddBad(null);
    lastPick.current = null;
    setAdd({
      customerId: "",
      typeName: "",
      price: "",
      workerId: "",
      address: "",
      date,
      endDate: "",
      crewIds: [],
      moreDays: [],
      pendingDay: "",
    });
  }

  async function submitAdd(e: Event) {
    e.preventDefault();
    if (!add) return;
    const cents = centsOf(add.price);
    const problem = addTaskProblem(add);
    if (problem || cents === null) {
      setAddBad(problem?.field ?? "price");
      // REQ-415 — the missing-service line names the account's own services
      const need = serviceHint(types, "need");
      setAddErr(
        problem?.key === "field.tk.needType"
          ? t(need.key, need.vars)
          : t(problem?.key ?? "field.tk.badPrice"),
      );
      return;
    }
    // REQ-1233 — more days picked: one task per day, and no last day
    const days = taskDays(add.date, add.moreDays, add.pendingDay);
    const separate = days.length > 1;
    const tooMany = separate ? taskDaysProblem(days) : null;
    if (tooMany) {
      setAddBad("days");
      setAddErr(t(tooMany.key, tooMany.vars));
      return;
    }
    // REQ-785 — the last day: never before the first, at most 31 days
    const span = separate ? null : jobSpanProblem(add.date, add.endDate);
    if (span) {
      setAddBad("end");
      setAddErr(t(span.key, "vars" in span ? span.vars : undefined));
      return;
    }
    setBusy(true);
    setAddErr(null);
    setAddBad(null);
    try {
      const what = {
        customerId: add.customerId,
        taskTypeName: add.typeName.trim(),
        priceCents: cents,
        workerId: add.workerId || undefined,
        address: add.address.trim() || undefined,
        crewIds: add.crewIds,
      };
      // REQ-1233 — separate days go in ONE request: all of them are made, or none
      const all = separate
        ? (await fieldClient.createTasksOnDays({ ...what, dates: days })).tasks
        : [
          await fieldClient.createTask({
            ...what,
            date: add.date,
            endDate: endDateToSend(add.date, add.endDate), // REQ-785
          }),
        ];
      const made = all[0];
      const here = all.filter((x) => x.date === date);
      if (here.length) setTasks((rows) => [...rows, ...here]);
      // REQ-340 (demo M37): the server put the task's address on a customer
      // who had none — mirror it so the next pick prefills it without a reload
      if (made.address) {
        setCustomers((rows) =>
          rows.map((c) =>
            c.id === made.customerId && !c.address?.trim()
              ? { ...c, address: made.address }
              : c
          )
        );
      }
      if (!types.some((x) => x.id === made.taskTypeId)) {
        setTypes((x) => [...x, {
          id: made.taskTypeId,
          userId: made.userId,
          name: made.taskTypeName,
          createdAt: "",
        }]);
      }
      // REQ-526 (demo m50) — a task on another day moves the list to that day
      // (go() clears the flash, so the flash is set after it) and names the day
      const notice = separate
        ? addedDaysNotice(all.map((x) => x.date), date, lang)
        : addedNotice(made.date, date, lang);
      if (notice.goTo) go(notice.goTo);
      setFlash(t(notice.key, notice.vars));
      setAdd(null);
    } catch (err) {
      const msg = errMsg(err);
      const bad = addTaskServerProblem(msg);
      setAddBad(bad?.field ?? null);
      setAddErr(bad ? t(bad.key) : msg);
    } finally {
      setBusy(false);
    }
  }

  // REQ-283 — the typed name is not a customer yet: add it (with the typed address) and pick it
  async function createCustomer(name: string) {
    setBusy(true);
    setAddErr(null);
    try {
      const address = add?.address.trim() || undefined;
      const made = await clientsClient.create({ name, address });
      const c: Customer = {
        id: made.id,
        name: made.name ?? name,
        address: made.address ?? address,
      };
      setCustomers((rows) =>
        [...rows.filter((x) => x.id !== c.id), c].sort((a, b) =>
          a.name.localeCompare(b.name)
        )
      );
      lastPick.current = c.id;
      setAdd((f) =>
        f && { ...f, customerId: c.id, address: f.address || c.address || "" }
      );
      if (addBad === "customer") setAddBad(null);
      setFlash(t("field.tk.customerAdded", { name: c.name }));
    } catch (err) {
      setAddErr(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  // REQ-165 — a service on the visit
  async function submitService(task: TaskView) {
    if (!service || service.taskId !== task.id) return;
    const name = service.typeName.trim();
    if (!name) return;
    const cents = service.price.trim() === ""
      ? undefined
      : centsOf(service.price);
    if (cents === null) return;
    setSaving(task.id);
    setError(null);
    try {
      const made = await fieldClient.addTaskService(task.id, {
        taskTypeName: name,
        priceCents: cents,
      });
      setTasks((rows) =>
        rows.some((x) => x.id === made.id)
          ? rows.map((x) => (x.id === made.id ? made : x))
          : [...rows, made]
      );
      setFlash(t("field.tk.serviceAdded"));
      setService(null);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setSaving(null);
    }
  }

  // REQ-1248 — "Edit": the whole task in one form
  function openEdit(x: TaskView) {
    setService(null);
    setConfirmDelete(null);
    setDates(null);
    setEdit({ taskId: x.id, form: taskEditForm(x), bad: null, err: null });
  }

  function patchEdit(p: Partial<TaskEditForm>) {
    setEdit((f) =>
      f && { ...f, form: { ...f.form, ...p }, bad: null, err: null }
    );
  }

  async function saveEdit(task: TaskView) {
    if (!edit || edit.taskId !== task.id) return;
    const problem = taskEditProblem(edit.form, !!task.oneOff);
    if (problem) {
      const need = problem.key === "field.tk.needType"
        ? serviceHint(types, "need")
        : { key: problem.key, vars: problem.vars };
      setEdit((f) =>
        f && { ...f, bad: problem.field, err: t(need.key, need.vars) }
      );
      return;
    }
    const patch = taskEditPayload(edit.form, task);
    if (!Object.keys(patch).length) {
      setEdit(null);
      return;
    }
    setSaving(task.id);
    setError(null);
    try {
      const next = await fieldClient.updateTask(task.id, patch);
      setEdit(null);
      if (!types.some((x) => x.id === next.taskTypeId)) {
        setTypes((x) => [...x, {
          id: next.taskTypeId,
          userId: next.userId,
          name: next.taskTypeName,
          createdAt: "",
        }]);
      }
      // a new day may take it off the day on screen (or a job may still cover it): read the day again
      if (patch.date || "endDate" in patch) await load(date);
      else replace(next);
      setFlash(t("field.tk.editSaved"));
    } catch (e) {
      const inv = invoiceIdOf(e);
      if (inv) {
        setEdit(null);
        replace({ ...task, invoiceId: inv });
      } else {
        const msg = errMsg(e);
        const bad = addTaskServerProblem(msg);
        setEdit((f) =>
          f && { ...f, bad: bad?.field ?? null, err: bad ? t(bad.key) : msg }
        );
      }
    } finally {
      setSaving(null);
    }
  }

  // REQ-785 — "Edit dates": a one-off's first and last day, and its other workers
  function openDates(x: TaskView) {
    setService(null);
    setConfirmDelete(null);
    setEdit(null);
    setDates({
      taskId: x.id,
      first: x.date,
      last: x.endDate ?? "",
      crewIds: x.crewIds ?? [],
      err: null,
    });
  }

  async function saveDates(task: TaskView) {
    if (!dates || dates.taskId !== task.id) return;
    const problem = !ISO.test(dates.first)
      ? { key: "field.tk.badEnd" }
      : jobSpanProblem(dates.first, dates.last);
    if (problem) {
      setDates((f) =>
        f && {
          ...f,
          err: t(problem.key, "vars" in problem ? problem.vars : undefined),
        }
      );
      return;
    }
    setSaving(task.id);
    setError(null);
    try {
      const next = await fieldClient.updateTask(task.id, {
        date: dates.first,
        endDate: endDateToSend(dates.first, dates.last) ?? null,
        crewIds: dates.crewIds.filter((id) => id !== task.workerId),
      });
      setDates(null);
      // the job may have left the day on screen, or still cover it: read the day again
      await load(date);
      setFlash(t("field.tk.datesSaved", { range: jobRange(next, lang) }));
    } catch (e) {
      const inv = invoiceIdOf(e);
      if (inv) {
        setDates(null);
        replace({ ...task, invoiceId: inv });
      } else setDates((f) => f && { ...f, err: errMsg(e) });
    } finally {
      setSaving(null);
    }
  }

  function commitPrice(task: TaskView) {
    const raw = priceDraft[task.id];
    if (raw === undefined) return;
    setPriceDraft((d) => {
      const { [task.id]: _drop, ...rest } = d;
      return rest;
    });
    const cents = centsOf(raw);
    if (cents === null) return;
    if (cents === task.priceCents) return;
    save(task, { priceCents: cents });
  }

  function commitNote(task: TaskView) {
    const raw = noteDraft[task.id];
    if (raw === undefined) return;
    setNoteDraft((d) => {
      const { [task.id]: _drop, ...rest } = d;
      return rest;
    });
    if (raw === (task.adminNote ?? "")) return;
    save(task, { adminNote: raw });
  }

  /** REQ-842 — a group's whole open day to another crew or worker; `to` is "crew:<id>" | "worker:<id>" */
  async function moveAll(lead: TaskView, to: string) {
    const [kind, id] = to.split(":");
    setBusy(true);
    setError(null);
    try {
      const r = await fieldClient.reassignDay({
        date,
        ...(lead.crewId
          ? { fromCrewId: lead.crewId }
          : { fromWorkerId: lead.workerId }),
        ...(kind === "crew" ? { toCrewId: id } : { toWorkerId: id }),
      });
      const name = kind === "crew"
        ? crews.find((c) => c.id === id)?.name ?? ""
        : workers.find((w) => w.id === id)?.name ?? "";
      setFlash(t("field.tk.movedAll", { n: r.moved, name }));
      await load(date);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const onEnter = (fn: () => void) => (e: KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      (e.currentTarget as HTMLInputElement).blur();
      fn();
    }
  };

  // REQ-284 — "To do" counts the open tasks; "Assigned" stays a per-task status
  const { done, toDo, notDone, counted } = daySummary(tasks);

  // REQ-365 — group by worker + zone id, in first-seen order; a one-off with no zone
  // is titled with the worker alone
  const groups = groupTasks(tasks);

  // the worker's note belongs to the visit — show it once per subscription+day
  const seenNote = new Set<string>();

  function statusChip(x: TaskView) {
    if (x.status === "complete") {
      return <span class="chip chip--green">{t("field.tk.done")}</span>;
    }
    if (x.status === "skipped") {
      return <span class="chip chip--muted">{t("field.tk.skipped")}</span>;
    }
    if (x.status === "deferred") {
      return (
        <span class="chip chip--amber">
          {t("field.tk.deferred", { date: (x.deferredTo ?? "").slice(5) })}
        </span>
      );
    }
    return <span class="chip">{t("field.tk.assigned")}</span>;
  }

  // REQ-415 (demo p11) — the Service example is the account's own task types, else neutral
  const typePhHint = serviceHint(types, "ph");
  const typePh = t(typePhHint.key, typePhHint.vars);

  const typeList = (
    <datalist id="tk-types">
      {types.map((x) => <option key={x.id} value={x.name} />)}
    </datalist>
  );

  function card(x: TaskView) {
    const noteKey = `${x.subscriptionId || x.customerId}|${x.date}`;
    const showNote = !!x.note && !seenNote.has(noteKey);
    if (showNote) seenNote.add(noteKey);
    const locked = !!x.invoiceId;
    const zero = x.addedBy === "worker" && x.priceCents === 0;
    const priceVal = priceDraft[x.id] ?? (x.priceCents / 100).toFixed(2);
    const noteVal = noteDraft[x.id] ?? x.adminNote ?? "";
    const cls = [
      "task",
      x.status === "complete" ? "task--done" : "",
      !isOpen(x) ? "task--skipped" : "",
    ].filter(Boolean)
      .join(" ");
    const asking = confirmDelete === x.id;
    const adding = service?.taskId === x.id;
    // REQ-785 — a job of several days: which of its days this is, and its form
    const span = jobDayOf(x, date);
    const editing = dates?.taskId === x.id ? dates : null;
    // REQ-1248 — this card's Edit form, and the customers it picks from (the task's own one even before the list lands)
    const editOpen = edit?.taskId === x.id ? edit : null;
    const editCustomers = customers.some((c) => c.id === x.customerId)
      ? customerOptions(customers)
      : [
        { id: x.customerId, label: x.customerName },
        ...customerOptions(customers),
      ];
    return (
      <div
        class={cls}
        key={x.id}
        data-cy="tk-task"
        data-id={x.id}
        data-status={x.status}
        data-worker={x.workerId}
        data-oneoff={x.oneOff ? "true" : undefined}
        data-end={x.endDate}
        style={isOpen(x) ? undefined : "opacity:.55"}
      >
        {/* REQ-159 — the office marks the task done, or re-opens it; inert once invoiced */}
        <button
          type="button"
          class="task__check"
          data-cy="tk-done"
          aria-pressed={x.status === "complete"}
          aria-label={x.status === "complete"
            ? t("field.tk.markOpen")
            : t("field.tk.markDone")}
          title={x.status === "complete"
            ? t("field.tk.markOpen")
            : t("field.tk.markDone")}
          disabled={locked || saving === x.id}
          onClick={() =>
            save(x, {
              status: x.status === "complete" ? "assigned" : "complete",
            })}
        >
          <I d={ICN.check} size={20} sw={3} />
        </button>
        <div>
          <div class="task__type">
            {x.taskTypeName}
            {x.oneOff && (
              <>
                {" "}
                <span class="chip chip--teal">{t("field.tk.oneOff")}</span>
              </>
            )}
            {x.addedBy === "worker" && (
              <>
                {" "}
                <span class="chip chip--pink">
                  {t("field.tk.extra")}
                  {x.addedByName ? ` · ${x.addedByName}` : ""}
                </span>
              </>
            )}
            {x.addedBy === "office" && !x.oneOff && (
              <>
                {" "}
                <span class="chip chip--pink">{t("field.tk.officeExtra")}</span>
              </>
            )}
            {x.deferredFrom && (
              <>
                {" "}
                <span class="chip chip--amber">
                  {t("field.tk.deferredFrom", {
                    date: x.deferredFrom.slice(5),
                  })}
                </span>
              </>
            )}
            {/* REQ-785 — one job on each of its days: "Day 2 of 3 · Nov 16 – Nov 18" */}
            {span && (
              <>
                {" "}
                <span
                  class="chip chip--amber"
                  data-cy="tk-span"
                  data-n={span.n}
                  data-of={span.of}
                >
                  {t("field.tk.jobDay", { n: span.n, total: span.of })} ·{" "}
                  {jobRange(x, lang)}
                </span>
              </>
            )}
          </div>
          <div class="task__client">{x.customerName}</div>
          {x.address && <div class="task__addr">{x.address}</div>}
          <div class="hint">
            {workerZoneLabel(x)}
          </div>
          {!!x.crewNames?.length && (
            <div class="hint" data-cy="tk-crew">
              {t("field.tk.crewLine", { names: x.crewNames.join(", ") })}
            </div>
          )}
          {/* REQ-842 — this crew/worker stands in for someone marked out */}
          {x.coverForName && (
            <div class="chip chip--amber" data-cy="tk-cover-for">
              {t("field.tk.coverFor", { name: x.coverForName })}
            </div>
          )}
          {showNote && (
            <div class="task__note">
              💬 <b>{t("field.tk.note")}:</b> {x.note}
            </div>
          )}
          <div
            class="office"
            style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap"
          >
            <input
              type="text"
              data-cy="tk-admin-note"
              placeholder={t("field.tk.officePh")}
              aria-label={t("field.tk.adminNote")}
              value={noteVal}
              disabled={saving === x.id}
              style={`flex:1;min-width:200px;${INPUT}`}
              onInput={(e) => {
                const v = (e.currentTarget as HTMLInputElement).value;
                setNoteDraft((d) => ({ ...d, [x.id]: v }));
              }}
              onBlur={() => commitNote(x)}
              onKeyDown={onEnter(() => commitNote(x))}
            />
            <label style="font-size:12px;color:var(--fg-muted);display:flex;align-items:center;gap:4px">
              {t("field.tk.price")} $
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                class={`num${zero ? " num--zero" : ""}`}
                data-cy="tk-price"
                aria-label={t("field.tk.price")}
                value={priceVal}
                readOnly={locked}
                disabled={saving === x.id}
                title={locked ? t("field.tk.invoiced") : undefined}
                style={`width:96px;text-align:right;${INPUT}`}
                onInput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setPriceDraft((d) => ({ ...d, [x.id]: v }));
                }}
                onBlur={() => commitPrice(x)}
                onKeyDown={onEnter(() => commitPrice(x))}
              />
            </label>
            {locked && (
              <a
                class="chip chip--amber"
                /* REQ-626: the chip opens THE invoice, not the list */
                href={x.invoiceId
                  ? `/invoices?open=${encodeURIComponent(x.invoiceId)}`
                  : "/invoices"}
                style="text-decoration:none"
              >
                {t("field.tk.invoiced")}
              </a>
            )}
          </div>
          {/* REQ-163/165/166 — the office's actions on the task */}
          <div
            class="office"
            style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap"
          >
            <label style="font-size:12px;color:var(--fg-muted);display:flex;align-items:center;gap:4px">
              {t("field.tk.worker")}
              <select
                data-cy="tk-worker"
                aria-label={t("field.tk.worker")}
                value={x.workerId}
                disabled={locked || saving === x.id}
                style={INPUT}
                onChange={(e) => {
                  const v = (e.currentTarget as HTMLSelectElement).value;
                  if (v && v !== x.workerId) save(x, { workerId: v });
                }}
              >
                {!workers.some((w) => w.id === x.workerId) && (
                  <option value={x.workerId}>{x.workerName}</option>
                )}
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </label>
            {/* REQ-1248 — a task on an invoice: why it is locked, and the way to change it */}
            {locked && x.invoiceId && (
              <span class="tk-locked" data-cy="tk-locked">
                <span data-cy="tk-locked-why">{t("field.tk.lockedWhy")}</span>
                <a
                  class="btn btn--ghost btn--sm"
                  data-cy="tk-edit-invoice"
                  href={invoiceEditHref(x.invoiceId)}
                >
                  <I d={ICN.pencil} size={12} /> {t("field.tk.editInvoice")}
                </a>
              </span>
            )}
            {!locked && !adding && !asking && !editing && !editOpen && (
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                data-cy="tk-edit"
                disabled={saving === x.id}
                onClick={() => openEdit(x)}
              >
                <I d={ICN.pencil} size={12} /> {t("field.tk.edit")}
              </button>
            )}
            {!adding && !asking && !editing && !editOpen && (
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                data-cy="tk-add-service"
                disabled={locked || saving === x.id}
                onClick={() => {
                  setConfirmDelete(null);
                  setDates(null);
                  setEdit(null);
                  setService({ taskId: x.id, typeName: "", price: "" });
                }}
              >
                <I d={ICN.plus} size={12} /> {t("field.tk.addService")}
              </button>
            )}
            {/* REQ-785 — a one-off's days (one, or a job of several) and its other workers */}
            {!adding && !asking && !editing && !editOpen && x.oneOff && (
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                data-cy="tk-edit-dates"
                disabled={locked || saving === x.id}
                onClick={() => openDates(x)}
              >
                <I d={ICN.cal} size={12} /> {t("field.tk.editDates")}
              </button>
            )}
            {!adding && !asking && !editing && !editOpen && (
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                data-cy="tk-delete"
                disabled={locked || saving === x.id}
                style="color:#a83b3b"
                onClick={() => {
                  setService(null);
                  setDates(null);
                  setEdit(null);
                  setConfirmDelete(x.id);
                }}
              >
                <I d={ICN.trash} size={12} /> {t("field.tk.delete")}
              </button>
            )}
            {asking && (
              <span
                data-cy="tk-delete-ask"
                style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"
              >
                <span style="font-size:13px">
                  {span
                    ? t("field.tk.deleteJobAsk", { n: span.of })
                    : t("field.tk.deleteAsk")}
                </span>
                <button
                  type="button"
                  class="btn btn--danger btn--sm"
                  data-cy="tk-delete-confirm"
                  disabled={saving === x.id}
                  onClick={() => remove(x)}
                >
                  {t("field.tk.deleteYes")}
                </button>
                <button
                  type="button"
                  class="btn btn--ghost btn--sm"
                  data-cy="tk-delete-cancel"
                  onClick={() => setConfirmDelete(null)}
                >
                  {t("field.common.cancel")}
                </button>
              </span>
            )}
          </div>
          {/* REQ-1248 — the whole task in one form; a repeat visit's task changes for this visit only */}
          {editOpen && (
            <form
              class="tk-edit"
              data-cy="tk-edit-form"
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                saveEdit(x);
              }}
            >
              <span class="tk-edit__title">{t("field.tk.editTitle")}</span>
              {!x.oneOff && (
                <p class="hint" data-cy="tk-edit-occurrence" style="margin:0">
                  {t("field.tk.editOccurrence")}
                </p>
              )}
              <div class="tk-edit__grid">
                <div class="field tk-edit__wide">
                  <span>{t("field.tk.customer")}</span>
                  <div data-cy="tk-edit-customer">
                    <SearchSelect
                      name="edit-customer"
                      options={editCustomers}
                      value={editOpen.form.customerId}
                      placeholder={t("field.tk.pickCustomer")}
                      invalid={editOpen.bad === "customer"}
                      onSelect={(o) => patchEdit({ customerId: o.id })}
                      onQuery={(q) => {
                        const cur = editCustomers.find((c) =>
                          c.id === editOpen.form.customerId
                        );
                        if (cur && q !== cur.label) {
                          patchEdit({ customerId: "" });
                        }
                      }}
                    />
                  </div>
                </div>
                <label class="field">
                  <span>{t("field.tk.type")}</span>
                  <input
                    type="text"
                    list="tk-types"
                    data-cy="tk-edit-type"
                    placeholder={typePh}
                    aria-invalid={editOpen.bad === "type" || undefined}
                    value={editOpen.form.typeName}
                    onInput={(e) =>
                      patchEdit({
                        typeName: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
                <label class="field">
                  <span>{t("field.tk.price")} ($)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    inputMode="decimal"
                    data-cy="tk-edit-price"
                    aria-invalid={editOpen.bad === "price" || undefined}
                    value={editOpen.form.price}
                    onInput={(e) =>
                      patchEdit({
                        price: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
                <label class="field tk-edit__wide">
                  <span>{t("field.tk.address")}</span>
                  <input
                    type="text"
                    data-cy="tk-edit-address"
                    value={editOpen.form.address}
                    onInput={(e) =>
                      patchEdit({
                        address: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
                <label class="field">
                  <span>
                    {x.oneOff ? t("field.tk.firstDay") : t("field.tk.date")}
                  </span>
                  <input
                    type="date"
                    data-cy="tk-edit-date"
                    aria-invalid={editOpen.bad === "date" || undefined}
                    value={editOpen.form.date}
                    onInput={(e) =>
                      patchEdit({
                        date: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
                {x.oneOff && (
                  <label class="field">
                    <span>{t("field.tk.lastDay")}</span>
                    <input
                      type="date"
                      data-cy="tk-edit-end"
                      min={editOpen.form.date}
                      aria-invalid={editOpen.bad === "end" || undefined}
                      value={editOpen.form.endDate}
                      onInput={(e) =>
                        patchEdit({
                          endDate: (e.currentTarget as HTMLInputElement).value,
                        })}
                    />
                  </label>
                )}
                <label class="field">
                  <span>{t("field.tk.worker")}</span>
                  <select
                    data-cy="tk-edit-worker"
                    aria-invalid={editOpen.bad === "worker" || undefined}
                    value={editOpen.form.workerId}
                    onChange={(e) => {
                      const v = (e.currentTarget as HTMLSelectElement).value;
                      // the job's worker is not also on its crew
                      patchEdit({
                        workerId: v,
                        crewIds: editOpen.form.crewIds.filter((id) => id !== v),
                      });
                    }}
                  >
                    {!workers.some((w) => w.id === x.workerId) && (
                      <option value={x.workerId}>{x.workerName}</option>
                    )}
                    {workers.map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </label>
                <label class="field tk-edit__wide">
                  <span>{t("field.tk.adminNote")}</span>
                  <input
                    type="text"
                    data-cy="tk-edit-note"
                    placeholder={t("field.tk.officePh")}
                    value={editOpen.form.adminNote}
                    onInput={(e) =>
                      patchEdit({
                        adminNote: (e.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </label>
              </div>
              <CrewPicks
                cy="tk-edit-crew"
                workers={crewChoices(workers, editOpen.form.workerId)}
                picked={editOpen.form.crewIds}
                onChange={(ids) => patchEdit({ crewIds: ids })}
              />
              {editOpen.err && (
                <div
                  class="alert"
                  role="alert"
                  data-cy="tk-edit-error"
                  style="margin:0"
                >
                  {editOpen.err}
                </div>
              )}
              <span class="tk-edit__actions">
                <button
                  type="submit"
                  class="btn btn--green btn--sm"
                  data-cy="tk-edit-save"
                  disabled={saving === x.id}
                >
                  {t("field.common.save")}
                </button>
                <button
                  type="button"
                  class="btn btn--sm edit-cancel"
                  data-cy="tk-edit-cancel"
                  onClick={() => setEdit(null)}
                >
                  {t("field.common.cancel")}
                </button>
              </span>
            </form>
          )}
          {editing && (
            <form
              data-cy="tk-dates-form"
              noValidate
              style="display:flex;flex-direction:column;gap:8px;margin-top:8px"
              onSubmit={(e) => {
                e.preventDefault();
                saveDates(x);
              }}
            >
              <span style="font-size:13px;font-weight:700">
                {t("field.tk.datesTitle")}
              </span>
              <span style="display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap">
                <label style="font-size:12px;color:var(--fg-muted);display:flex;flex-direction:column;gap:4px">
                  {t("field.tk.firstDay")}
                  <input
                    type="date"
                    data-cy="tk-dates-start"
                    value={editing.first}
                    required
                    style={INPUT}
                    onChange={(e) => {
                      const v = (e.currentTarget as HTMLInputElement).value;
                      setDates((f) => f && { ...f, first: v, err: null });
                    }}
                  />
                </label>
                <label style="font-size:12px;color:var(--fg-muted);display:flex;flex-direction:column;gap:4px">
                  {t("field.tk.lastDay")}
                  <input
                    type="date"
                    data-cy="tk-dates-end"
                    value={editing.last}
                    min={editing.first}
                    aria-invalid={!!editing.err || undefined}
                    style={INPUT}
                    onChange={(e) => {
                      const v = (e.currentTarget as HTMLInputElement).value;
                      setDates((f) => f && { ...f, last: v, err: null });
                    }}
                  />
                </label>
                <span class="hint" data-cy="tk-dates-span">
                  {jobDays({ date: editing.first, endDate: editing.last }) > 1
                    ? t("field.tk.spanDays", {
                      n: jobDays({
                        date: editing.first,
                        endDate: editing.last,
                      }),
                      range: jobRange(
                        { date: editing.first, endDate: editing.last },
                        lang,
                      ),
                    })
                    : t("field.tk.lastDayHint")}
                </span>
              </span>
              <CrewPicks
                cy="tk-dates-crew"
                workers={crewChoices(workers, x.workerId)}
                picked={editing.crewIds}
                onChange={(ids) =>
                  setDates((f) => f && { ...f, crewIds: ids, err: null })}
              />
              {editing.err && (
                <div class="alert" style="margin:0" role="alert">
                  {editing.err}
                </div>
              )}
              <span style="display:flex;gap:8px;align-items:center">
                <button
                  type="submit"
                  class="btn btn--green btn--sm"
                  data-cy="tk-dates-save"
                  disabled={saving === x.id}
                >
                  {t("field.common.save")}
                </button>
                <button
                  type="button"
                  class="btn btn--ghost btn--sm"
                  data-cy="tk-dates-cancel"
                  onClick={() => setDates(null)}
                >
                  {t("field.common.cancel")}
                </button>
              </span>
            </form>
          )}
          {adding && service && (
            <form
              data-cy="tk-service-form"
              style="display:flex;gap:8px;align-items:center;margin-top:8px;flex-wrap:wrap"
              onSubmit={(e) => {
                e.preventDefault();
                submitService(x);
              }}
            >
              <input
                type="text"
                list="tk-types"
                data-cy="tk-service-type"
                placeholder={typePh}
                aria-label={t("field.tk.type")}
                value={service.typeName}
                required
                style={`flex:1;min-width:160px;${INPUT}`}
                onInput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setService((s) => s && { ...s, typeName: v });
                }}
              />
              <label style="font-size:12px;color:var(--fg-muted);display:flex;align-items:center;gap:4px">
                $
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  data-cy="tk-service-price"
                  aria-label={t("field.tk.price")}
                  value={service.price}
                  style={`width:96px;text-align:right;${INPUT}`}
                  onInput={(e) => {
                    const v = (e.currentTarget as HTMLInputElement).value;
                    setService((s) => s && { ...s, price: v });
                  }}
                />
              </label>
              <button
                type="submit"
                class="btn btn--green btn--sm"
                data-cy="tk-service-save"
                disabled={saving === x.id}
              >
                {t("field.common.save")}
              </button>
              <button
                type="button"
                class="btn btn--ghost btn--sm"
                data-cy="tk-service-cancel"
                onClick={() => setService(null)}
              >
                {t("field.common.cancel")}
              </button>
            </form>
          )}
        </div>
        <div class="task__meta">
          <b>{fmtMoneyExact(x.priceCents)}</b>
          {statusChip(x)}
        </div>
      </div>
    );
  }

  return (
    <>
      <FieldHead
        eyebrow={t("field.tk.eyebrow", { done, n: counted })}
        title={t("field.tk.title")}
        sub={t("field.tk.sub")}
      >
        {
          /* REQ-611 — a group, not a <label>: a label names its FIRST labelable
            descendant, which made the prev chevron read "Day 2026-11-12 Today" */
        }
        <div
          class="field"
          style="min-width:0"
          role="group"
          aria-labelledby="tk-date-label"
        >
          <label id="tk-date-label" for="tk-date">{t("field.tk.date")}</label>
          {/* REQ-1239 — wraps: with bigger letters on a phone, Today moves under the date instead of off the screen */}
          <span style="display:flex;gap:4px;align-items:center;flex-wrap:wrap">
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              data-cy="tk-prev"
              aria-label={t("field.tk.prevDay")}
              title={t("field.tk.prevDay")}
              onClick={() => go(shiftIso(date, -1))}
            >
              <Icon name="chevron-left" size={14} />
            </button>
            <input
              type="date"
              id="tk-date"
              data-cy="tk-date"
              value={date}
              onChange={(e) => go((e.currentTarget as HTMLInputElement).value)}
            />
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              data-cy="tk-next"
              aria-label={t("field.tk.nextDay")}
              title={t("field.tk.nextDay")}
              onClick={() => go(shiftIso(date, 1))}
            >
              <Icon name="chevron-right" size={14} />
            </button>
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              onClick={() => go(todayIso())}
            >
              {t("field.common.today")}
            </button>
          </span>
        </div>
        {/* REQ-164 — the page's one primary action */}
        <button
          type="button"
          class="btn btn--green"
          data-cy="tk-add"
          disabled={busy || add !== null}
          onClick={openAdd}
        >
          <I d={ICN.plus} size={14} /> {t("field.tk.add")}
        </button>
      </FieldHead>

      {typeList}

      {add && (
        <form
          class="panel"
          data-cy="tk-add-form"
          style="margin-bottom:14px"
          // REQ-521 (demo m54) — the Customer box is a hidden input the browser never checks, so its
          // own bubble landed on Service; addTaskProblem decides instead: customer → service → price
          noValidate
          onSubmit={submitAdd}
        >
          <h3 class="panel__title">
            <I d={ICN.plus} size={16} /> {t("field.tk.addTitle")}
          </h3>
          <p class="hint" style="margin:0 0 10px">{t("field.tk.addHint")}</p>
          <div class="row">
            <div class="field">
              <span>{t("field.tk.customer")}</span>
              <div data-cy="tk-customer">
                <SearchSelect
                  name="customer"
                  options={customerOptions(customers)}
                  value={add.customerId}
                  placeholder={t("field.tk.pickCustomer")}
                  invalid={addBad === "customer"}
                  onCreate={createCustomer}
                  createLabel={(n) => t("field.tk.addCustomer", { name: n })}
                  onSelect={(o) => {
                    const previous = customers.find((c) =>
                      c.id === lastPick.current
                    );
                    lastPick.current = o.id;
                    const picked = customers.find((c) => c.id === o.id);
                    setAdd((f) =>
                      f && {
                        ...f,
                        customerId: o.id,
                        address: !f.address.trim() ||
                            f.address === (previous?.address ?? "")
                          ? picked?.address ?? ""
                          : f.address,
                      }
                    );
                  }}
                  onQuery={(q) => {
                    const current = customers.find((c) =>
                      c.id === add.customerId
                    );
                    if (current && q !== current.name) {
                      setAdd((f) => f && { ...f, customerId: "" });
                    }
                  }}
                />
              </div>
            </div>
            <label class="field">
              <span>{t("field.tk.type")}</span>
              <input
                type="text"
                list="tk-types"
                data-cy="tk-add-type"
                placeholder={typePh}
                aria-invalid={addBad === "type" || undefined}
                value={add.typeName}
                required
                onInput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setAdd((f) => f && { ...f, typeName: v });
                }}
              />
            </label>
            <label class="field">
              <span>{t("field.tk.price")} ($)</span>
              <input
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                data-cy="tk-add-price"
                aria-invalid={addBad === "price" || undefined}
                value={add.price}
                required
                onInput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setAdd((f) => f && { ...f, price: v });
                }}
              />
            </label>
          </div>
          <div class="row">
            <label class="field">
              <span>{t("field.tk.worker")}</span>
              <select
                data-cy="tk-add-worker"
                aria-invalid={addBad === "worker" || undefined}
                value={add.workerId}
                onChange={(e) => {
                  const v = (e.currentTarget as HTMLSelectElement).value;
                  // REQ-785 — the job's worker is not also on its crew
                  setAdd((f) =>
                    f && {
                      ...f,
                      workerId: v,
                      crewIds: f.crewIds.filter((id) => id !== v),
                    }
                  );
                }}
              >
                <option value="">{t("field.tk.pickWorker")}</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
              {
                /* REQ-521 (demo m54) — no workers yet: say so, and the way to add one */
              }
              {workersLoaded && workers.length === 0 && (
                <span class="hint" data-cy="tk-add-no-workers">
                  {t("field.tk.noWorkers")}{" "}
                  <a class="link" href="/field/workers">
                    {t("field.tk.addWorkerLink")}
                  </a>
                </span>
              )}
              {/* REQ-1238 — the worker is not on the list: invite them without leaving the task */}
              {!invite && (
                <button
                  type="button"
                  class="tk-invite__open"
                  data-cy="tk-invite-open"
                  onClick={(e) => {
                    e.preventDefault();
                    setInvited(null);
                    setInvite({
                      name: "",
                      phone: "",
                      pin: suggestPin(),
                      busy: false,
                      tried: false,
                      err: null,
                    });
                  }}
                >
                  {t("field.tk.inviteOpen")}
                </button>
              )}
            </label>
            <label class="field">
              <span>{t("field.tk.address")}</span>
              <input
                type="text"
                data-cy="tk-add-address"
                value={add.address}
                onInput={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setAdd((f) => f && { ...f, address: v });
                }}
              />
            </label>
            <label class="field">
              <span>{t("field.tk.firstDay")}</span>
              <input
                type="date"
                data-cy="tk-add-date"
                value={add.date}
                required
                onChange={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setAdd((f) => f && { ...f, date: v });
                }}
              />
            </label>
            {/* REQ-785 — a job of several days: its last day (blank = one day) */}
            <label class="field">
              <span>{t("field.tk.lastDay")}</span>
              <input
                type="date"
                data-cy="tk-add-end"
                value={separateDays ? "" : add.endDate}
                disabled={separateDays}
                min={add.date}
                aria-invalid={addBad === "end" || undefined}
                onChange={(e) => {
                  const v = (e.currentTarget as HTMLInputElement).value;
                  setAdd((f) => f && { ...f, endDate: v });
                  if (addBad === "end") setAddBad(null);
                }}
              />
              <span class="hint" data-cy="tk-add-span">
                {separateDays
                  ? t("field.tk.lastDayOff")
                  : jobDays({ date: add.date, endDate: add.endDate }) > 1
                  ? t("field.tk.spanDays", {
                    n: jobDays({ date: add.date, endDate: add.endDate }),
                    range: jobRange(
                      { date: add.date, endDate: add.endDate },
                      lang,
                    ),
                  })
                  : t("field.tk.lastDayHint")}
              </span>
            </label>
          </div>
          {/* REQ-1238 — invite a worker from the task: name, cell, PIN → texted, and picked above */}
          {invite && (() => {
            const bad = invite.tried ? inviteProblems(invite) : {};
            const onEnter = (e: KeyboardEvent) => {
              if (e.key === "Enter") {
                e.preventDefault();
                sendInvite();
              }
            };
            return (
              <div class="tk-invite" data-cy="tk-invite-form">
                <p class="hint" style="margin:0">{t("field.tk.inviteHint")}</p>
                <div class="tk-invite__fields">
                  <label class="field">
                    <span>{t("field.tk.inviteName")}</span>
                    <input
                      type="text"
                      data-cy="tk-invite-name"
                      autocomplete="off"
                      aria-invalid={bad.name ? true : undefined}
                      value={invite.name}
                      onKeyDown={onEnter}
                      onInput={(e) => {
                        const v = (e.currentTarget as HTMLInputElement).value;
                        setInvite((f) => f && { ...f, name: v });
                      }}
                    />
                    {bad.name && (
                      <span class="field-error" role="alert">
                        {t(bad.name)}
                      </span>
                    )}
                  </label>
                  <label class="field">
                    <span>{t("field.tk.inviteCell")}</span>
                    <input
                      type="tel"
                      inputMode="numeric"
                      data-cy="tk-invite-phone"
                      autocomplete="off"
                      aria-invalid={bad.phone ? true : undefined}
                      value={invite.phone}
                      onKeyDown={onEnter}
                      onInput={(e) => {
                        const v = (e.currentTarget as HTMLInputElement).value;
                        setInvite((f) => f && { ...f, phone: v });
                      }}
                    />
                    {bad.phone && (
                      <span class="field-error" role="alert">
                        {t(bad.phone)}
                      </span>
                    )}
                  </label>
                  <label class="field">
                    <span>{t("field.wk.pin")}</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={4}
                      data-cy="tk-invite-pin"
                      autocomplete="off"
                      aria-invalid={bad.pin ? true : undefined}
                      value={invite.pin}
                      onKeyDown={onEnter}
                      onInput={(e) => {
                        const v = (e.currentTarget as HTMLInputElement).value
                          .replace(/\D+/g, "").slice(0, 4);
                        setInvite((f) => f && { ...f, pin: v });
                      }}
                    />
                    {bad.pin && (
                      <span class="field-error" role="alert">{t(bad.pin)}</span>
                    )}
                  </label>
                </div>
                {invite.err && (
                  <p class="alert" data-cy="tk-invite-error" role="alert">
                    {invite.err}
                  </p>
                )}
                <div class="tk-invite__actions">
                  <button
                    type="button"
                    class="btn btn--green btn--sm"
                    data-cy="tk-invite-send"
                    aria-busy={invite.busy}
                    disabled={invite.busy}
                    onClick={sendInvite}
                  >
                    {invite.busy
                      ? t("field.common.loading")
                      : t("field.tk.inviteSend")}
                  </button>
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm"
                    data-cy="tk-invite-cancel"
                    disabled={invite.busy}
                    onClick={() => setInvite(null)}
                  >
                    {t("field.common.cancel")}
                  </button>
                </div>
              </div>
            );
          })()}
          {invited && (
            <div
              class="tk-invite tk-invite--done"
              data-cy="tk-invite-done"
              data-texted={invited.texted ? "true" : "false"}
            >
              <p
                class={invited.texted ? "hint" : "alert"}
                role="status"
                style="margin:0"
              >
                {t(
                  invited.texted
                    ? "field.tk.inviteDone"
                    : "field.tk.inviteNotTexted",
                  { name: invited.name },
                )}
              </p>
              {!invited.texted && invited.shareText && (
                <textarea
                  readOnly
                  rows={3}
                  class="share-text"
                  data-cy="tk-invite-share"
                  style="width:100%;resize:vertical;margin-top:8px"
                  value={invited.shareText}
                  onFocus={(e) =>
                    (e.currentTarget as HTMLTextAreaElement).select()}
                />
              )}
            </div>
          )}
          {/* REQ-1233 — the same service on other, separate days: each day its own task */}
          <div class="row">
            <MoreDays
              first={add.date}
              more={add.moreDays}
              pending={add.pendingDay}
              lang={lang}
              bad={addBad === "days"}
              onChange={(moreDays, pendingDay) => {
                setAdd((f) => f && { ...f, moreDays, pendingDay });
                if (addBad === "days") setAddBad(null);
              }}
            />
          </div>
          {/* REQ-785 — "assign workers": more workers on the job, besides its worker */}
          <div class="row">
            <CrewPicks
              cy="tk-add-crew"
              workers={crewChoices(workers, add.workerId)}
              picked={add.crewIds}
              onChange={(ids) => setAdd((f) => f && { ...f, crewIds: ids })}
            />
          </div>
          {addErr && (
            <div class="alert" style="margin:0 0 10px" role="alert">
              {addErr}
            </div>
          )}
          <div style="display:flex;gap:8px;align-items:center">
            <button
              type="submit"
              class="btn btn--green"
              data-cy="tk-add-save"
              disabled={busy}
            >
              {t("field.common.save")}
            </button>
            <button
              type="button"
              class="btn btn--ghost"
              data-cy="tk-add-cancel"
              onClick={() => setAdd(null)}
            >
              {t("field.common.cancel")}
            </button>
          </div>
        </form>
      )}

      <div class="workload" data-cy="tk-summary" style="align-items:center">
        <span class="hint" style="font-weight:700">{fmtDay(date, lang)}</span>
        <span class="chip chip--green">{t("field.tk.done")} {done}</span>
        <span class="chip">{t("field.tk.toDo")} {toDo}</span>
        {notDone > 0 && (
          <span class="chip chip--muted">
            {t("field.tk.skipped")} {notDone}
          </span>
        )}
      </div>

      {flash && (
        <div
          class="chip chip--green"
          data-cy="tk-flash"
          style="margin-bottom:12px"
        >
          {flash}
        </div>
      )}
      {error && (
        <div class="alert" style="margin:0 0 12px" role="alert">{error}</div>
      )}

      {skipped.length > 0 && (
        <div class="panel" style="margin-bottom:14px">
          <h3 class="panel__title">
            <I d={ICN.hardhat} size={16} />{" "}
            {t("field.tk.skippedGen", { n: skipped.length })}
          </h3>
          <div class="alert" style="margin:0 0 10px">
            {t("field.asg.unstaffed")}
          </div>
          <div class="tasks">
            {skipped.map((s) => (
              <div
                class="rsub"
                key={s.subscriptionId}
                data-cy="tk-unstaffed"
                style="cursor:default"
              >
                <span class="rsub__name">{s.customerName}</span>
                <span class="rsub__addr">
                  {s.address}
                  {/* REQ-841 — which services no crew on the zone does */}
                  {!!s.taskTypeNames?.length && (
                    <span data-cy="tk-unstaffed-types">
                      {` · ${s.taskTypeNames.join(", ")}`}
                    </span>
                  )}
                </span>
                <a
                  class="chip chip--pink"
                  href="/field/assignments"
                  style="text-decoration:none"
                >
                  {s.regionName}
                </a>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading && tasks.length === 0 && (
        <div class="panel hint">{t("field.common.loading")}</div>
      )}
      {!loading && tasks.length === 0 && (
        <div class="panel hint">{t("field.tk.none")}</div>
      )}

      {groups.map(({ key, title, rows }) => {
        const lead = rows[0];
        const open = rows.filter(isOpen);
        return (
          <div class="panel" key={key} data-cy="tk-group">
            <h3
              class="panel__title"
              style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"
            >
              <I d={ICN.hardhat} size={16} /> {title}{" "}
              {/* REQ-841 — the crew this group goes out as */}
              {lead.crewName && (
                <span class="chip" data-cy="tk-group-crew">
                  {lead.crewName}
                </span>
              )}
              <span class="count">
                {rows.filter((r) => r.status === "complete").length}/{open
                  .length}
              </span>
            </h3>
            {/* REQ-842 — the whole day's work of this worker/crew, moved at once (outside the title: the title is the group's name) */}
            {open.length > 0 && workersLoaded && (
              <div style="display:flex;justify-content:flex-end;margin:-6px 0 8px">
                <select
                  data-cy="tk-move-all"
                  aria-label={t("field.tk.moveAll")}
                  disabled={busy}
                  value=""
                  style={INPUT}
                  onChange={(e) => {
                    const v = (e.currentTarget as HTMLSelectElement).value;
                    if (v) moveAll(lead, v);
                  }}
                >
                  <option value="">{t("field.tk.moveAll")}</option>
                  {crews.filter((c) => c.id !== lead.crewId).map((c) => (
                    <option key={c.id} value={`crew:${c.id}`}>
                      {t("field.crew.select")}: {c.name}
                    </option>
                  ))}
                  {workers.filter((w) => w.id !== lead.workerId).map((w) => (
                    <option key={w.id} value={`worker:${w.id}`}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div class="tasks">{rows.map(card)}</div>
          </div>
        );
      })}
    </>
  );
}
