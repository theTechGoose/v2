/** REQ-899/904 — GET /communications/threads, GET /communications/threads/:peer — the signed-in user's line.
 *  REQ-1269 — PUT /communications/threads/:id { name }: name a number that is not a customer's. */
import { Body, Context, Controller, Get, Param, Put } from "#danet/core";
import { parseThreadName } from "@communications/dto/mod.ts";
import type { ExecutionContext } from "#danet/core";
import { UserStore } from "@users/domain/data/user-store/mod.ts";
import { SessionStore } from "@users/domain/data/session-store/mod.ts";
import { requireUser } from "@users/domain/coordinators/require-user/mod.ts";
import { Threads } from "@communications/domain/coordinators/threads/mod.ts";
import { LineContext } from "@communications/domain/coordinators/line-context/mod.ts";

@Controller("communications/threads")
export class ThreadsController {
  constructor(
    private threads: Threads,
    private lineContext: LineContext,
    private users: UserStore,
    private sessions: SessionStore,
  ) {}

  @Get()
  async list(@Context() ctx: ExecutionContext) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return await this.threads.list(await this.lineContext.forUser(user.id));
  }

  /** REQ-1269: our thread record only — the phone company never sees the name */
  @Put(":id")
  async rename(
    @Context() ctx: ExecutionContext,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const user = await requireUser(ctx, this.sessions, this.users);
    const name = parseThreadName(body);
    return {
      thread: await this.threads.rename(
        id,
        name,
        await this.lineContext.forUser(user.id),
      ),
    };
  }

  @Get(":peer")
  async get(@Context() ctx: ExecutionContext, @Param("peer") peer: string) {
    const user = await requireUser(ctx, this.sessions, this.users);
    return await this.threads.get(
      decodeURIComponent(peer),
      await this.lineContext.forUser(user.id),
    );
  }
}
