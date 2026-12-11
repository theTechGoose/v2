/**
 * REQ-1250 — a repeat visit's customer, changed in its Edit form (/field/subscriptions): the form
 * needs a customer picked whether it is new or edited, and the PUT body carries `customerId` only
 * when the pick differs from the visit's customer. Pure.
 */

/** the message key when no customer is picked; null when one is */
export function subsCustomerProblem(
  customerId: string,
): "field.subs.pickCustomer" | null {
  return customerId.trim() ? null : "field.subs.pickCustomer";
}

/** `{ customerId }` when the edit picked another customer, else nothing */
export function subsCustomerPatch(
  picked: string,
  original: string | undefined,
): { customerId?: string } {
  return picked && picked !== original ? { customerId: picked } : {};
}
