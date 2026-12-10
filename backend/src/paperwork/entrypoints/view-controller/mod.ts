import {
  Body,
  Context,
  Controller,
  Delete,
  type ExecutionContext,
  Get,
  Param,
  Post,
  Put,
  Query,
} from "#danet/core";
import { ViewStore } from "@paperwork/domain/data/view-store/mod.ts";
import { QuoteStore } from "@paperwork/domain/data/quote-store/mod.ts";
import { InvoiceStore } from "@paperwork/domain/data/invoice-store/mod.ts";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { SummarizePaperworkViews } from "@paperwork/domain/coordinators/summarize-paperwork-views/mod.ts";
import { ownViews } from "@paperwork/domain/business/view-access/mod.ts";
import {
  PAPERWORK_TYPES,
  type PaperworkType,
  parseCreateView,
  parseUpdateView,
  type View,
} from "@paperwork/dto/view.ts";

const NOT_FOUND = { ok: false, reason: "not_found" };
const isType = (v: unknown): v is PaperworkType =>
  PAPERWORK_TYPES.includes(v as PaperworkType);

/**
 * Document views (who opened a quote or an invoice link, and when).
 *
 * REQ-1229 — every route is the signed-in account's own. Before, none of them looked at the
 * session: GET /views listed every account's views (their document ids are the keys to the
 * public pages), and anyone could add, change or delete them. Now: no session → 401; a
 * document, or a view, that is not the account's → 404 (never "forbidden": nothing is
 * confirmed to exist). Opens are recorded by the server when the customer's page loads
 * (public-controller); POST here is the account adding one to its OWN document.
 */
@Controller("views")
export class ViewController {
  constructor(
    private store: ViewStore,
    private summarize: SummarizePaperworkViews,
    private quotes: QuoteStore,
    private invoices: InvoiceStore,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  @Post()
  async create(@Context() ctx: ExecutionContext, @Body() body: unknown) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const dto = parseCreateView(body);
    if (!(await owns(this, dto.paperworkType, dto.paperworkId, user.id))) {
      return ctx.json(NOT_FOUND, 404);
    }
    return this.store.create({ ...dto, userId: user.id });
  }

  @Get()
  async list(
    @Context() ctx: ExecutionContext,
    @Query("paperworkType") paperworkType?: string,
    @Query("paperworkId") paperworkId?: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    if (paperworkType !== undefined && !isType(paperworkType)) return [];
    if (paperworkType && paperworkId) {
      if (!(await owns(this, paperworkType, paperworkId, user.id))) {
        return ctx.json(NOT_FOUND, 404);
      }
      return this.store.listByPaperwork(paperworkType, paperworkId);
    }
    const all = paperworkType
      ? await this.store.listByType(paperworkType)
      : await this.store.list();
    // records from before the stamp: theirs when the document is theirs
    const unstamped = all.some((v) => !v.userId);
    const ownedIds = new Set<string>();
    if (unstamped) {
      const [quotes, invoices] = await Promise.all([
        this.quotes.listByUser(user.id),
        this.invoices.listByUser(user.id),
      ]);
      for (const d of [...quotes, ...invoices]) ownedIds.add(d.id);
    }
    return ownViews(all, { userId: user.id, ownedIds });
  }

  @Get("summary/:paperworkType/:paperworkId")
  async summary(
    @Context() ctx: ExecutionContext,
    @Param("paperworkType") paperworkType: string,
    @Param("paperworkId") paperworkId: string,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    if (
      !isType(paperworkType) ||
      !(await owns(this, paperworkType, paperworkId, user.id))
    ) {
      return ctx.json(NOT_FOUND, 404);
    }
    return this.summarize.run(paperworkType, paperworkId);
  }

  @Get(":id")
  async get(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const view = await ownedView(this, id, user.id);
    return view ?? ctx.json(NOT_FOUND, 404);
  }

  @Put(":id")
  async update(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    if (!(await ownedView(this, id, user.id))) return ctx.json(NOT_FOUND, 404);
    const patch = parseUpdateView(body);
    // a view stays on its document and in its account
    delete patch.paperworkType;
    delete patch.paperworkId;
    delete (patch as { userId?: unknown }).userId;
    return this.store.update(id, patch);
  }

  @Delete(":id")
  async delete(@Context() ctx: ExecutionContext, @Param("id") id: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    if (!(await ownedView(this, id, user.id))) return ctx.json(NOT_FOUND, 404);
    await this.store.delete(id);
    return { ok: true };
  }
}

/** the stores the two checks below read (module functions: Danet routes every method of a
 *  controller class) */
interface Stores {
  store: ViewStore;
  quotes: QuoteStore;
  invoices: InvoiceStore;
}

/** is this document the account's? (a missing one is simply not theirs) */
async function owns(
  c: unknown,
  type: PaperworkType,
  id: string,
  userId: string,
): Promise<boolean> {
  const { quotes, invoices } = c as Stores;
  try {
    if (type === "quote") await quotes.getOwned(id, userId);
    else await invoices.getOwned(id, userId);
    return true;
  } catch {
    return false;
  }
}

/** the view when it is the account's (by its stamp, else by its document), else null */
async function ownedView(
  c: unknown,
  id: string,
  userId: string,
): Promise<View | null> {
  const { store } = c as Stores;
  const view = await store.get(id).catch(() => null);
  if (!view) return null;
  if (view.userId) return view.userId === userId ? view : null;
  return (await owns(c, view.paperworkType, view.paperworkId, userId)) ? view : null;
}
