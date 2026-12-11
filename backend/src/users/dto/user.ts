import type { LeadOrigin } from "#lead-origin/mod.ts";
import { IsIn, IsOptional, IsString, validateSync } from "#class-validator";
import { plainToInstance } from "#class-transformer";
import type { Features } from "#features";
import { accountEmailError } from "#quote-flow/settings-fields.ts"; // REQ-501
import { IDLE_LOGOUT_CHOICES } from "#idle-logout/mod.ts"; // REQ-929
import { SEARCH_MODES, type SearchMode } from "#search-mode/mod.ts"; // REQ-1225
import { TEXT_SIZES, type TextSize } from "#text-size/mod.ts"; // REQ-1239

export type Language = "en" | "es";

export interface User {
  id: string;
  phoneNumber: string;
  /**
   * REQ-211 — where the account came from: the landing page its signup was made on and the ad
   * that brought the person. Stamped once at creation from the OTP record; NEVER part of
   * UpdateUserDto — the CRM's lead source reads it on every sync.
   */
  origin?: LeadOrigin;
  /** REQ-039 (NW-52): set when the account was closed — the row and the
   *  phone index stay so the person can recover it later. */
  deletedAt?: string;
  name?: string;
  email?: string;
  language?: Language;
  /** REQ-929 — the person's own "sign out after inactivity" minutes (0/unset = Never) */
  idleLogoutMinutes?: number;
  /** REQ-1225 — the person's own top-bar search: "simple" (client names only) or "full" (unset = full) */
  searchMode?: SearchMode;
  /** REQ-1239 — the person's own text size: "normal", "large" or "larger" (unset = normal) */
  textSize?: TextSize;
  /** REQ-1226 — the OWNER's rule for everyone on this account: sign out after this many idle
   *  minutes (0/unset = each person decides). Lives on the account's record only. */
  accountIdleLogoutMinutes?: number;
  /**
   * Platform super-admin flag. Gates the /admin surface (user search,
   * grant/revoke, impersonation). NEVER part of UpdateUserDto — it can only
   * be flipped through the guarded grant/revoke endpoints or the bootstrap,
   * so it can never be set from an arbitrary PUT /me body.
   */
  superAdmin?: boolean;
  /**
   * REQ-177: per-account feature flags (keys from shared/features.ts). NEVER part of
   * UpdateUserDto — the only write path is UserStore.setFeature, behind the super-admin route.
   */
  features?: Features;
  /**
   * `onboardedAt` is the server ISO timestamp of the FIRST time the user
   * reached the end of the /welcome wizard or left it; once set it never
   * changes. `onboardingSkipped` records whether that first time was a skip.
   * A record, not a gate (REQ-091): where a code lands and when the wizard
   * lets go are read off the questions still open on the profile.
   *
   * NEVER part of UpdateUserDto — they are stamped only through the dedicated
   * `UserStore.markOnboarded` write path (POST /me/onboarded), so they can't
   * ride in on an arbitrary PUT /me body.
   */
  onboardedAt?: string;
  onboardingSkipped?: boolean;
  /**
   * REQ-227: question → ISO time the person pressed that step's Skip in the wizard. A deferred
   * question is still open (the next code asks it again), but the dashboard lets the person
   * through once every open question is deferred. NEVER part of UpdateUserDto — the only write
   * path is `UserStore.deferOnboarding` (POST /me/onboarding/deferred).
   */
  onboardingDeferred?: Partial<Record<string, string>>;
  /**
   * REQ-1274: when the account's registration was counted for the ads (its own first landing on
   * the dashboard — Meta's CompleteRegistration). Once set it never changes, so no browser, device
   * or later visit counts the account again. NEVER part of UpdateUserDto — the only write path is
   * `UserStore.claimRegistration` (POST /me/registration).
   */
  registrationReportedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsOptional()
  @IsIn(["en", "es"])
  language?: Language;

  /** REQ-929 — one of 0 (Never), 15, 30, 60, 120, 240 */
  @IsOptional()
  @IsIn([...IDLE_LOGOUT_CHOICES])
  idleLogoutMinutes?: number;

  /** REQ-1225 — "full" or "simple" */
  @IsOptional()
  @IsIn([...SEARCH_MODES])
  searchMode?: SearchMode;

  /** REQ-1239 — "normal", "large" or "larger" */
  @IsOptional()
  @IsIn([...TEXT_SIZES])
  textSize?: TextSize;

  /** REQ-1226 — the owner's rule for the account: one of 0 (each person decides), 15, 30, 60, 120, 240 */
  @IsOptional()
  @IsIn([...IDLE_LOGOUT_CHOICES])
  accountIdleLogoutMinutes?: number;
}

/**
 * A refused PUT /me body. Danet answers `error.status || 500`, so this is a 400; REQ-501 (demo
 * M35): a malformed email's message is the dictionary key (`customer.invalidEmail`) the client shows.
 */
export class UserInputError extends Error {
  readonly status = 400;
  constructor(message: string) {
    super(message);
    this.name = "UserInputError";
  }
}

export function parseUpdateUser(input: unknown): UpdateUserDto {
  // REQ-929: @IsOptional lets a null through; "no setting" is 0, never null
  if ((input as { idleLogoutMinutes?: unknown } | null)?.idleLogoutMinutes === null) {
    throw new UserInputError("invalid user patch: idleLogoutMinutes");
  }
  // REQ-1226: same for the account's rule
  if ((input as { accountIdleLogoutMinutes?: unknown } | null)?.accountIdleLogoutMinutes === null) {
    throw new UserInputError("invalid user patch: accountIdleLogoutMinutes");
  }
  // REQ-1225: same for the search mode — "no choice" is absent, never null
  if ((input as { searchMode?: unknown } | null)?.searchMode === null) {
    throw new UserInputError("invalid user patch: searchMode");
  }
  // REQ-1239: same for the text size
  if ((input as { textSize?: unknown } | null)?.textSize === null) {
    throw new UserInputError("invalid user patch: textSize");
  }
  const dto = plainToInstance(UpdateUserDto, input);
  const errors = validateSync(dto);
  if (errors.length) {
    throw new UserInputError(`invalid user patch: ${JSON.stringify(errors)}`);
  }
  // REQ-501 (demo M35): "carl@@jensen" is not an address; "" still clears the email
  const emailErr = dto.email === undefined ? null : accountEmailError(dto.email);
  if (emailErr) throw new UserInputError(emailErr);
  if (dto.email !== undefined) dto.email = dto.email.trim();
  return dto;
}
