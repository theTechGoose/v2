import type { View } from "@paperwork/dto/view.ts";

/**
 * REQ-1229 — which document views a signed-in account may see: the ones stamped with its
 * userId, and — for records written before the stamp existed — the ones on a document it owns.
 * A stamp always wins: a stamped view is never someone else's because of a document list.
 */
export function ownViews<V extends Pick<View, "paperworkId" | "userId">>(
  views: V[],
  who: { userId: string; ownedIds: ReadonlySet<string> },
): V[] {
  return views.filter((v) =>
    v.userId ? v.userId === who.userId : who.ownedIds.has(v.paperworkId)
  );
}
