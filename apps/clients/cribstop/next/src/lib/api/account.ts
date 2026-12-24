import {
  DEFAULT_PASSWORD_POLICY,
  type PasswordClass,
  type PasswordPolicy,
} from '@/lib/password-rules';

interface LoginRequest {
  email: string;
  password: string;
  remember?: boolean;
}

export interface LoginResponse {
  email: string;
  accessToken?: string;
  expiresIn?: number;
}

export interface SessionResponse {
  authenticated: boolean;
  email?: string;
}

export interface ProfileResponse {
  email?: string;
  emailConfirmed?: boolean;
  firstName?: string;
  lastName?: string;
  displayName?: string;
  bio?: string;
  dateOfBirth?: string;
  emailNotificationsEnabled?: boolean;
  smsNotificationsEnabled?: boolean;
  pushNotificationsEnabled?: boolean;
  marketingOptIn?: boolean;
}

export interface ProfileUpdateRequest {
  firstName?: string;
  lastName?: string;
  displayName?: string;
  bio?: string;
  dateOfBirth?: string;
  emailNotificationsEnabled?: boolean;
  smsNotificationsEnabled?: boolean;
  pushNotificationsEnabled?: boolean;
  marketingOptIn?: boolean;
}

async function post<T = unknown>(path: string, payload: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const body = await res.json().catch(() => null);

  if (!res.ok) {
    const message =
      typeof body?.error === 'string' && body.error.length > 0
        ? body.error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }

  return body as T;
}

/**
 * A `401` from `/account/login`. Identity answers wrong password and an unconfirmed account with
 * the same status and body (#147), so this carries no more detail than that: a caller must offer
 * both remedies (reset password, resend confirmation) without asserting which applies.
 */
export class SignInFailedError extends Error {
  constructor() {
    super('Sign-in failed');
    this.name = 'SignInFailedError';
  }
}

/**
 * The password was right, but the account asks for an emailed code on a new device (#818).
 * `timing` carries the resend wait, the code life and, when no code went out, why (#813).
 */
export class DeviceCodeRequiredError extends Error {
  constructor(public timing: CodeTiming) {
    super('A code is needed for this device');
    this.name = 'DeviceCodeRequiredError';
  }
}

export async function loginAccount(payload: LoginRequest): Promise<LoginResponse> {
  const res = await fetch('/api/account/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) throw new SignInFailedError();

  const body = await res.json().catch(() => null);
  // Right password, new device: the account sent a code and holds the sign-in until it checks (#818).
  if (res.status === 202 && body?.deviceCodeRequired === true) {
    throw new DeviceCodeRequiredError(toTiming(body));
  }
  if (!res.ok) {
    const message =
      typeof body?.error === 'string' && body.error.length > 0
        ? body.error
        : `Request failed (${res.status})`;
    throw new Error(message);
  }

  return body as LoginResponse;
}

/** The Google OAuth client ID, or `null` when sign-in with Google is off (#1049). Never throws. */
export async function getGoogleClientId(): Promise<string | null> {
  try {
    const res = await fetch('/api/google-config');
    if (!res.ok) return null;
    const body = await res.json();
    return typeof body?.clientId === 'string' && body.clientId ? body.clientId : null;
  } catch {
    return null;
  }
}

export interface GoogleLoginResponse extends LoginResponse {
  /** True when this sign-in opened the account. */
  created?: boolean;
}

/**
 * Signs in, or signs up, with a Google ID token (#1049). A `401` means the token or the account
 * was refused and throws SignInFailedError. A `503` means Google sign-in is off. An account that
 * asks for a new-device code throws DeviceCodeRequiredError (#818).
 */
export async function loginWithGoogle(
  credential: string,
  remember = false,
): Promise<GoogleLoginResponse> {
  const res = await postJson('/api/account/login/google', { credential, remember });
  if (res.status === 401) throw new SignInFailedError();
  const body = await res.json().catch(() => null);
  if (res.status === 202 && body?.deviceCodeRequired === true) {
    throw new DeviceCodeRequiredError(toTiming(body));
  }
  if (!res.ok || !body) throw new Error(`Request failed (${res.status})`);
  return body as GoogleLoginResponse;
}

export async function logoutAccount(): Promise<void> {
  await post('/api/account/logout', {});
}

export async function getSession(): Promise<SessionResponse> {
  const res = await fetch('/api/account/session');
  if (!res.ok) return { authenticated: false };
  return res.json();
}

export class AuthError extends Error {
  constructor(public status: number) {
    super('Authentication failed');
    this.name = 'AuthError';
  }
}

export async function getProfile(signal?: AbortSignal): Promise<ProfileResponse> {
  const res = await fetch('/api/account/profile', { signal });
  if (res.status === 401) throw new AuthError(401);
  if (!res.ok) throw new Error('Failed to fetch profile');
  return res.json();
}

export async function updateProfile(data: ProfileUpdateRequest): Promise<ProfileResponse> {
  const res = await fetch('/api/account/profile', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error('Failed to update profile');
  return res.json();
}

/** A `429` from the recovery endpoints. `retryAfterSeconds` comes from the server's `Retry-After`. */
export class RateLimitError extends Error {
  constructor(public retryAfterSeconds: number) {
    super('Too many requests');
    this.name = 'RateLimitError';
  }
}

function retryAfterSeconds(res: Response): number {
  const parsed = Number(res.headers.get('Retry-After'));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 60;
}

/** The outcome of a used "This wasn't me" link. The `invalid` status covers an unknown, used and expired token alike. */
export type SecureAccountOutcome =
  | { status: 'secured'; emailRestored: boolean }
  | { status: 'invalid' }
  | { status: 'failed' };

/** Sends the token from the notice link. The token is the proof: it is sent once, in the body. */
export async function secureAccount(token: string): Promise<SecureAccountOutcome> {
  const res = await fetch('/api/account/secure', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  }).catch(() => null);

  if (!res) return { status: 'failed' };
  if (res.ok) {
    const body = await res.json().catch(() => null);
    return { status: 'secured', emailRestored: body?.emailRestored === true };
  }
  if (res.status === 400) return { status: 'invalid' };
  return { status: 'failed' };
}

/** A 503 from the email-code endpoints: codes cannot be sent or checked right now. */
export class CodesUnavailableError extends Error {
  constructor() {
    super('Email codes are unavailable');
    this.name = 'CodesUnavailableError';
  }
}

/** A 422 from the email-code endpoints: mail to this address cannot be delivered (#664). */
export class UndeliverableEmailError extends Error {
  constructor() {
    super('Email to this address cannot be delivered');
    this.name = 'UndeliverableEmailError';
  }
}

/** Why a code send queued no code (#813). */
export type CodeNotSentReason =
  | 'cooldown'
  | 'hourly_cap'
  | 'daily_cap'
  | 'network_cap'
  | 'locked'
  | 'pending'
  | 'notice';

const NOT_SENT_REASONS: readonly CodeNotSentReason[] = [
  'cooldown',
  'hourly_cap',
  'daily_cap',
  'network_cap',
  'locked',
  'pending',
  'notice',
];

export interface CodeTiming {
  resendAfterSeconds: number;
  expiresInSeconds: number;
  /**
   * Set when the call queued no code. An answer from an older API has no `sent` field, which
   * reads as sent.
   */
  notSentReason?: CodeNotSentReason;
}

export interface IdentifyResult extends CodeTiming {
  next: 'password' | 'code';
}

async function postJson(path: string, payload: unknown): Promise<Response> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 429) throw new RateLimitError(retryAfterSeconds(res));
  if (res.status === 503) throw new CodesUnavailableError();
  return res;
}

function toTiming(body: Record<string, unknown> | null): CodeTiming {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const timing: CodeTiming = {
    resendAfterSeconds: num(body?.resendAfterSeconds),
    expiresInSeconds: num(body?.expiresInSeconds),
  };
  if (body?.sent === false) {
    const reason = body?.reason as CodeNotSentReason;
    // An unknown reason still must not read as sent.
    timing.notSentReason = NOT_SENT_REASONS.includes(reason) ? reason : 'cooldown';
  }
  return timing;
}

async function readCodeAnswer(res: Response, failure: string) {
  const body = await res.json().catch(() => null);
  if (res.status === 422 && body?.error === 'undeliverable') throw new UndeliverableEmailError();
  // A send call changes nothing, so a gateway 502 or 504 is the same outage as a 503.
  if (res.status >= 500) throw new CodesUnavailableError();
  if (!res.ok) throw new Error(failure);
  return body as Record<string, unknown> | null;
}

/**
 * Email-first entry call. The answer reveals only the next step, never the account itself.
 * Throws RateLimitError on 429, UndeliverableEmailError on 422 and CodesUnavailableError on 5xx.
 */
export async function identifyEmail(email: string): Promise<IdentifyResult> {
  const res = await postJson('/api/account/identify', { email });
  const body = await readCodeAnswer(res, 'Unable to continue');
  return {
    next: body?.next === 'password' ? 'password' : 'code',
    ...toTiming(body),
  };
}

export type VerifyCodeResult =
  | { ok: true; signupProof: string }
  | { ok: false; attemptsLeft: number | null };

/** Checks the 6-digit code. A wrong code returns ok: false. A lock throws RateLimitError. */
export async function verifySignupCode(email: string, code: string): Promise<VerifyCodeResult> {
  const res = await postJson('/api/account/signup/verify', { email, code });
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.signupProof === 'string') {
    return { ok: true, signupProof: body.signupProof };
  }
  if (res.status === 400 && body?.error === 'invalid_code') {
    const left = body?.attemptsLeft;
    return { ok: false, attemptsLeft: typeof left === 'number' ? left : null };
  }
  throw new Error('Unable to check the code');
}

export async function resendSignupCode(email: string): Promise<CodeTiming> {
  const res = await postJson('/api/account/signup/resend', { email });
  return toTiming(await readCodeAnswer(res, 'Unable to send a new code'));
}

export async function changeSignupEmail(oldEmail: string, newEmail: string): Promise<CodeTiming> {
  const res = await postJson('/api/account/signup/change-email', { oldEmail, newEmail });
  if (!res.ok) throw new Error('Unable to change the email');
  return toTiming(await res.json().catch(() => null));
}

export type PasswordRejectionCode =
  | 'too_short'
  | 'missing_upper'
  | 'missing_lower'
  | 'missing_digit'
  | 'missing_symbol'
  | 'too_long'
  | 'breached';

function knownRejections(errors: unknown): PasswordRejectionCode[] {
  const known: PasswordRejectionCode[] = [
    'too_short',
    'missing_upper',
    'missing_lower',
    'missing_digit',
    'missing_symbol',
    'too_long',
    'breached',
  ];
  return Array.isArray(errors)
    ? errors.filter((e): e is PasswordRejectionCode => known.includes(e as PasswordRejectionCode))
    : [];
}

export type CompleteSignupOutcome =
  | { ok: true; session: LoginResponse }
  | { ok: false; reason: 'invalid_proof' }
  | { ok: false; reason: 'email_unavailable' }
  | { ok: false; reason: 'password_rejected'; errors: PasswordRejectionCode[] };

/** Sets the password and signs in. The proof is single use and stays in the caller's memory. */
export async function completeSignup(payload: {
  email: string;
  signupProof: string;
  password: string;
}): Promise<CompleteSignupOutcome> {
  const res = await postJson('/api/account/signup/complete', payload);
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, session: body as LoginResponse };
  if (res.status === 401) return { ok: false, reason: 'invalid_proof' };
  if (res.status === 409) return { ok: false, reason: 'email_unavailable' };
  if (res.status === 400 && body?.error === 'password_rejected') {
    return { ok: false, reason: 'password_rejected', errors: knownRejections(body.errors) };
  }
  throw new Error('Unable to create the account');
}

export type VerifyResetResult =
  | { ok: true; resetProof: string }
  | { ok: false; attemptsLeft: number | null };

/** Starts a reset. The answer is the same for every address, so callers show neutral copy. */
export async function startPasswordReset(email: string): Promise<CodeTiming> {
  const res = await postJson('/api/account/password/reset/start', { email });
  if (!res.ok) throw new Error('Unable to send the code');
  return toTiming(await res.json().catch(() => null));
}

/** Checks the reset code. A wrong code returns ok: false. A lock throws RateLimitError. */
export async function verifyResetCode(email: string, code: string): Promise<VerifyResetResult> {
  const res = await postJson('/api/account/password/reset/verify', { email, code });
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.resetProof === 'string') {
    return { ok: true, resetProof: body.resetProof };
  }
  if (res.status === 400 && body?.error === 'invalid_code') {
    const left = body?.attemptsLeft;
    return { ok: false, attemptsLeft: typeof left === 'number' ? left : null };
  }
  throw new Error('Unable to check the code');
}

export type CompleteResetOutcome =
  | { ok: true }
  | { ok: false; reason: 'invalid_proof' }
  | { ok: false; reason: 'password_rejected'; errors: PasswordRejectionCode[] };

/** Sets the new password. It signs nobody in: the reset ends every session. */
export async function completePasswordReset(payload: {
  email: string;
  resetProof: string;
  newPassword: string;
}): Promise<CompleteResetOutcome> {
  const res = await postJson('/api/account/password/reset/complete', payload);
  if (res.ok) return { ok: true };
  const body = await res.json().catch(() => null);
  if (res.status === 401) return { ok: false, reason: 'invalid_proof' };
  if (res.status === 400 && body?.error === 'password_rejected') {
    return { ok: false, reason: 'password_rejected', errors: knownRejections(body.errors) };
  }
  throw new Error('Unable to reset the password');
}

export type EmailChangeStartResult =
  | ({ ok: true; stepUp: 'oldEmailCode' | null } & CodeTiming)
  | { ok: false; reason: 'invalid_email' }
  | { ok: false; reason: 'step_up_failed'; attemptsLeft: number | null };

/**
 * Starts an email change. With no `currentPassword` and no `oldEmailCode`, the server sends a
 * code to the current address and answers `stepUp: 'oldEmailCode'`. The answer is the same for a
 * taken and a free address. A `401` or a `403` (no cookie or bearer session) throws AuthError.
 */
export async function startEmailChange(payload: {
  newEmail: string;
  currentPassword?: string;
  oldEmailCode?: string;
}): Promise<EmailChangeStartResult> {
  const res = await postJson('/api/account/email/change/start', payload);
  const body = await res.json().catch(() => null);
  if (res.ok) {
    return {
      ok: true,
      stepUp: body?.stepUp === 'oldEmailCode' ? 'oldEmailCode' : null,
      ...toTiming(body),
    };
  }
  if (res.status === 400 && body?.error === 'invalid_email') {
    return { ok: false, reason: 'invalid_email' };
  }
  if (res.status === 403 && body?.error === 'step_up_failed') {
    const left = body?.attemptsLeft;
    return {
      ok: false,
      reason: 'step_up_failed',
      attemptsLeft: typeof left === 'number' ? left : null,
    };
  }
  if (res.status === 401 || res.status === 403) throw new AuthError(res.status);
  throw new Error('Unable to start the email change');
}

export type EmailChangeVerifyResult =
  | { ok: true; email: string; accessToken?: string }
  | { ok: false; attemptsLeft: number | null };

/** Checks the code sent to the new address. Success swaps the email and re-issues the session. */
export async function verifyEmailChange(
  code: string,
  newEmail?: string,
): Promise<EmailChangeVerifyResult> {
  const res = await postJson('/api/account/email/change/verify', { code, newEmail });
  const body = await res.json().catch(() => null);
  if (res.ok && typeof body?.email === 'string') {
    return { ok: true, email: body.email, accessToken: body.accessToken };
  }
  if (res.status === 400 && body?.error === 'invalid_code') {
    const left = body?.attemptsLeft;
    return { ok: false, attemptsLeft: typeof left === 'number' ? left : null };
  }
  if (res.status === 401 || res.status === 403) throw new AuthError(res.status);
  throw new Error('Unable to check the code');
}

export type ChangePasswordOutcome =
  | { ok: true; email: string; accessToken?: string }
  | { ok: false; reason: 'wrong_password' }
  | { ok: false; reason: 'password_rejected'; errors: PasswordRejectionCode[] };

/** Changes the password. Success ends every other session and re-issues this one. */
export async function changePassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<ChangePasswordOutcome> {
  const res = await postJson('/api/account/password/change', payload);
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, email: body?.email ?? '', accessToken: body?.accessToken };
  if (res.status === 400 && body?.error === 'wrong_password') {
    return { ok: false, reason: 'wrong_password' };
  }
  if (res.status === 400 && body?.error === 'password_rejected') {
    return { ok: false, reason: 'password_rejected', errors: knownRejections(body.errors) };
  }
  if (res.status === 401 || res.status === 403) throw new AuthError(res.status);
  throw new Error('Unable to change the password');
}

let cachedPasswordPolicy: PasswordPolicy | null = null;

/** The password policy from /api/account/password-policy. Falls back to the default. */
export async function getPasswordPolicy(): Promise<PasswordPolicy> {
  if (cachedPasswordPolicy !== null) return cachedPasswordPolicy;
  try {
    const res = await fetch('/api/account/password-policy');
    if (res.ok) {
      const body = await res.json().catch(() => null);
      if (
        Number.isInteger(body?.minLength) &&
        Number.isInteger(body?.passphraseLength) &&
        body.minLength > 0 &&
        body.passphraseLength >= body.minLength
      ) {
        const classes: PasswordClass[] = Array.isArray(body.requiredClasses)
          ? body.requiredClasses.filter((c: unknown): c is PasswordClass =>
              ['upper', 'lower', 'digit', 'symbol'].includes(c as string),
            )
          : DEFAULT_PASSWORD_POLICY.requiredClasses;
        cachedPasswordPolicy = {
          minLength: body.minLength,
          passphraseLength: body.passphraseLength,
          requiredClasses: classes,
        };
        return cachedPasswordPolicy;
      }
    }
  } catch {
    // Network failure. Use the default below.
  }
  return DEFAULT_PASSWORD_POLICY;
}

export type DeviceSignInResult =
  | { ok: true; session: LoginResponse }
  | { ok: false; reason: 'invalid_code'; attemptsLeft: number | null };

/**
 * Second step of a sign-in from a new device. The password goes again with the code. A wrong code
 * returns `ok: false`. A wrong password throws SignInFailedError. A lock throws RateLimitError.
 */
export async function verifyDeviceSignIn(payload: {
  email: string;
  password: string;
  code: string;
  remember?: boolean;
}): Promise<DeviceSignInResult> {
  return readDeviceSignIn(await postJson('/api/account/login/device', payload));
}

async function readDeviceSignIn(res: Response): Promise<DeviceSignInResult> {
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, session: body as LoginResponse };
  if (res.status === 401) throw new SignInFailedError();
  if (res.status === 400 && body?.error === 'invalid_code') {
    const left = body?.attemptsLeft;
    return {
      ok: false,
      reason: 'invalid_code',
      attemptsLeft: typeof left === 'number' ? left : null,
    };
  }
  throw new Error('Unable to check the code');
}

/** Second step of a Google sign-in from a new device. The credential goes again with the code. */
export async function verifyGoogleDeviceSignIn(payload: {
  credential: string;
  code: string;
  remember?: boolean;
}): Promise<DeviceSignInResult> {
  return readDeviceSignIn(await postJson('/api/account/login/google', payload));
}

/** Sends a new device code for a Google sign-in. The credential gates the send. */
export async function resendGoogleDeviceCode(credential: string): Promise<CodeTiming> {
  const res = await postJson('/api/account/login/google', { credential });
  if (res.status !== 202) throw new Error('Unable to send a new code');
  return toTiming(await res.json().catch(() => null));
}

/** Sends a new device code. The password gates the send. */
export async function resendDeviceCode(email: string, password: string): Promise<CodeTiming> {
  const res = await postJson('/api/account/login/device/resend', { email, password });
  if (res.status === 401) throw new SignInFailedError();
  return toTiming(await readCodeAnswer(res, 'Unable to send a new code'));
}

export interface TrustedDevice {
  id: string;
  label: string;
  firstSeenAt: string;
  lastUsedAt: string;
  current: boolean;
}

export interface NewDeviceSetting {
  enabled: boolean;
  devices: TrustedDevice[];
}

/** The new-device setting and the device list. A `401` or `403` throws AuthError. */
export async function getNewDeviceSetting(): Promise<NewDeviceSetting> {
  const res = await fetch('/api/account/security/new-device');
  if (res.status === 401 || res.status === 403) throw new AuthError(res.status);
  if (!res.ok) throw new Error('Unable to load the setting');
  const body = await res.json().catch(() => null);
  return {
    enabled: body?.enabled === true,
    devices: Array.isArray(body?.devices) ? body.devices : [],
  };
}

export type SetNewDeviceOutcome =
  | { ok: true; enabled: boolean }
  | { ok: false; reason: 'wrong_password' };

/**
 * Turns the setting on or off. The password is the step-up proof. A wrong password returns
 * `ok: false` and counts toward the sign-in lock, so a lock throws RateLimitError. No way to send
 * a code throws CodesUnavailableError.
 */
export async function setNewDeviceSetting(
  enabled: boolean,
  currentPassword: string,
): Promise<SetNewDeviceOutcome> {
  const res = await fetch('/api/account/security/new-device', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled, currentPassword }),
  });
  if (res.status === 429) throw new RateLimitError(retryAfterSeconds(res));
  if (res.status === 503) throw new CodesUnavailableError();
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, enabled: body?.enabled === true };
  if (res.status === 403 && body?.error === 'step_up_failed') {
    return { ok: false, reason: 'wrong_password' };
  }
  if (res.status === 401 || res.status === 403) throw new AuthError(res.status);
  throw new Error('Unable to change the setting');
}

/** Signs a device out of "trusted". It asks for a code at its next sign-in. */
export async function removeTrustedDevice(id: string): Promise<void> {
  const res = await fetch(`/api/account/security/new-device/devices/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (res.status === 401 || res.status === 403) throw new AuthError(res.status);
  if (!res.ok && res.status !== 404) throw new Error('Unable to remove the device');
}
