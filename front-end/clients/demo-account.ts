/**
 * HTTP client for the shared demo account (REQ-1179 / REQ-1182).
 *   GET  /demo-account/status → is the signed-in account a demo
 *   POST /demo-account/reset  → put the original demo back (its owner only)
 */
import { api, type ApiOptions } from "../lib/api.ts";

export type DemoAccountStatus =
  | { demo: false }
  | { demo: true; seededAt: string; seeds: number };

export const demoAccountClient = {
  status: (opts: ApiOptions = {}) =>
    api.get<DemoAccountStatus>("/demo-account/status", opts),
  reset: (opts: ApiOptions = {}) =>
    api.post<{ ok: boolean }>("/demo-account/reset", {}, opts),
};
