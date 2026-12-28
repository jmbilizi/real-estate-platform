'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff } from 'lucide-react';
import type { AuthErrorCode } from '@cribstop/property-contracts';
import { linkAnonToAccount, trackEvent } from '@/lib/analytics';
import { useApp } from '@/lib/context';
import { useToast } from '@/lib/useToast';
import {
  changeSignupEmail,
  type CodeNotSentReason,
  CodesUnavailableError,
  CodeTiming,
  DeviceCodeRequiredError,
  getGoogleClientId,
  identifyEmail,
  RateLimitError,
  resendDeviceCode,
  resendGoogleDeviceCode,
  SignInFailedError,
  startPasswordReset,
  UndeliverableEmailError,
} from '@/lib/api/account';
import AuthCodeStep, { UNDELIVERABLE_COPY } from '@/components/AuthCodeStep';
import GoogleSignInButton from '@/components/GoogleSignInButton';
import AuthSetPasswordStep, { SetPasswordFailure } from '@/components/AuthSetPasswordStep';

/** Keyed by hostname so it never collides across environments or domains. */
function getRememberEmailKey() {
  return `cribstop_remember_email_${typeof window !== 'undefined' ? window.location.hostname : 'default'}`;
}

type Step = 'email' | 'password' | 'code' | 'setPassword' | 'forgot' | 'resetPassword';

const UNAVAILABLE_COPY = 'Sign-up is unavailable right now. Try again soon.';

function entryError(err: unknown): string {
  if (err instanceof RateLimitError) {
    return `Too many tries. Try again in ${err.retryAfterSeconds} seconds.`;
  }
  if (err instanceof CodesUnavailableError) return UNAVAILABLE_COPY;
  if (err instanceof UndeliverableEmailError) return UNDELIVERABLE_COPY;
  return 'Something went wrong. Try again.';
}

/**
 * Funnel events (#827). Every event carries a fixed `error_code` at most, never the email, the
 * code or the password.
 */
type AuthFunnelEvent =
  | 'auth_identify_shown'
  | 'auth_code_sent'
  | 'auth_code_verified'
  | 'auth_signup_done'
  | 'auth_fail';

type AuthProps = {
  error_code?: AuthErrorCode;
  method?: 'password' | 'email_code' | 'google';
  entry_point?: string;
  is_new_account?: boolean;
};

function trackAuth(event: AuthFunnelEvent, props?: AuthProps): void {
  trackEvent(event, { surface: 'auth', ...(props && { props }) });
}

/** The fixed code for an error thrown by an account call. */
function authErrorCode(err: unknown): AuthErrorCode {
  if (err instanceof RateLimitError) return 'rate_limited';
  if (err instanceof CodesUnavailableError) return 'unavailable';
  if (err instanceof UndeliverableEmailError) return 'undeliverable';
  return 'network';
}

const linkButton = 'inline-flex min-h-11 items-center font-medium text-brand hover:underline';

export default function AuthForm({
  initialMode = 'login',
  onSuccess,
  variant = 'page',
  reasonNotice,
}: {
  /** 'forgot' opens the reset screen. The other values open the email-first flow. */
  initialMode?: 'login' | 'signup' | 'forgot';
  onSuccess?: () => void;
  /** 'page': always shows the card border/shadow. 'modal': plain on mobile, card on sm+ */
  variant?: 'page' | 'modal';
  /** Why the form opened, when an action needs an account ("Sign in to save homes."). */
  reasonNotice?: string;
}) {
  const [step, setStep] = useState<Step>(initialMode === 'forgot' ? 'forgot' : 'email');
  const [email, setEmail] = useState('');
  const [emailFocused, setEmailFocused] = useState(false);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  // Set on a 401 from /account/login. Wrong password and a lockout look the same on purpose.
  const [loginFailed, setLoginFailed] = useState(false);
  // The code step serves sign-up and password reset. Its copy must stay neutral for a reset:
  // the server never says whether the address has an account.
  const [codeFlow, setCodeFlow] = useState<'signup' | 'reset' | 'device' | 'google'>('signup');
  // The password of a sign-in that waits for a device code. It lives in memory only.
  const [devicePassword, setDevicePassword] = useState<string | null>(null);
  // The Google ID token of a sign-in that waits for a device code. It lives in memory only.
  const [googleCredential, setGoogleCredential] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeTiming, setCodeTiming] = useState<CodeTiming>({
    resendAfterSeconds: 0,
    expiresInSeconds: 0,
  });
  // Set when identify queued no code, with the reason (#813).
  const [codeNotSent, setCodeNotSent] = useState<CodeNotSentReason | undefined>(undefined);
  // The address a code was sent to. A different address on the email step calls change-email.
  const [codeRun, setCodeRun] = useState(0);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  // The one-time sign-up proof. It lives in memory only: never in the URL, storage or logs.
  const [signupProof, setSignupProof] = useState<string | null>(null);
  const [resetProof, setResetProof] = useState<string | null>(null);
  const { login, loginWithGoogle, completeDeviceLogin, completeGoogleDeviceLogin } = useApp();
  const { toast } = useToast();
  const router = useRouter();

  // The Google client ID. It stays null, and the Google button hidden, until the server gives one (#1049).
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void getGoogleClientId().then((id) => {
      if (active && id) setGoogleClientId(id);
    });
    return () => {
      active = false;
    };
  }, []);

  // Pre-fill email and remember checkbox from a previous "Remember me" login.
  useEffect(() => {
    try {
      const saved = localStorage.getItem(getRememberEmailKey());
      if (saved) {
        setEmail(saved);
        setRemember(true);
      }
    } catch {
      // localStorage unavailable (SSR safety, private browsing)
    }
  }, []);

  // Each step renders in the same position. Focus moves to its first field, or to the heading
  // when the step has none, so a screen reader follows the flow.
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const field = rootRef.current?.querySelector<HTMLInputElement>(
      'form input:not([type="checkbox"]):not([readonly]):not([disabled])',
    );
    (field ?? headingRef.current)?.focus();
  }, [step]);

  // `auth_identify_shown` fires when the email step appears. The ref keeps StrictMode and a
  // re-render from sending it twice. Leaving the step and coming back sends it again.
  const shownStepRef = useRef<Step | null>(null);
  useEffect(() => {
    if (shownStepRef.current === step) return;
    shownStepRef.current = step;
    if (step === 'email') trackAuth('auth_identify_shown', { entry_point: initialMode });
  }, [step, initialMode]);

  const goToStep = (next: Step) => {
    setStep(next);
    setPassword('');
    setShowPassword(false);
    setFormError(null);
    setLoginFailed(false);
    setNotice(null);
    // A proof lives only while its own step shows.
    if (next !== 'resetPassword') setResetProof(null);
    if (next !== 'code') {
      setDevicePassword(null);
      setGoogleCredential(null);
    }
    if (next !== 'setPassword') setSignupProof(null);
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!address) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      const result = await identifyEmail(address);
      if (result.next === 'password') {
        setPendingEmail(null);
        goToStep('password');
      } else {
        // identify has sent the code. change-email drops the code held for the old address. Its
        // answer is not needed, so a failure there never blocks the new code step.
        if (pendingEmail && pendingEmail.toLowerCase() !== address.toLowerCase()) {
          await changeSignupEmail(pendingEmail, address).catch(() => undefined);
        }
        setPendingEmail(address);
        setCodeFlow('signup');
        setCodeTiming(result);
        setCodeNotSent(result.notSentReason);
        setCodeRun((n) => n + 1);
        if (!result.notSentReason) {
          trackAuth('auth_code_sent', { method: 'email_code', entry_point: 'signup' });
        }
        goToStep('code');
      }
    } catch (err) {
      trackAuth('auth_fail', { error_code: authErrorCode(err) });
      setFormError(entryError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setLoginFailed(false);
    setIsSubmitting(true);
    try {
      await login(email, password, remember);
      try {
        if (remember) {
          localStorage.setItem(getRememberEmailKey(), email);
        } else {
          localStorage.removeItem(getRememberEmailKey());
        }
      } catch {
        // ignore
      }
      linkAnonToAccount();
      toast('Welcome back!');
      if (onSuccess) onSuccess();
      else router.push('/');
    } catch (err) {
      if (err instanceof SignInFailedError) {
        trackAuth('auth_fail', { method: 'password', error_code: 'invalid_credentials' });
        setLoginFailed(true);
      } else if (err instanceof DeviceCodeRequiredError) {
        // The password was right and the account sent a code. Keep the password in memory for the code step.
        setDevicePassword(password);
        setCodeFlow('device');
        setCodeTiming(err.timing);
        setCodeNotSent(err.timing.notSentReason);
        setCodeRun((n) => n + 1);
        goToStep('code');
      } else if (err instanceof CodesUnavailableError) {
        toast('Sign-in codes are unavailable right now. Try again soon.', 'error');
      } else {
        trackAuth('auth_fail', { method: 'password', error_code: 'network' });
        toast(err instanceof Error ? err.message : 'Authentication request failed', 'error');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGoogleCredential = async (credential: string) => {
    setFormError(null);
    setIsSubmitting(true);
    try {
      const { created } = await loginWithGoogle(credential, remember);
      if (created) trackAuth('auth_signup_done', { method: 'google', is_new_account: true });
      linkAnonToAccount();
      toast(created ? 'Welcome to Cribstop!' : 'Welcome back!');
      if (onSuccess) onSuccess();
      else router.push('/');
    } catch (err) {
      if (err instanceof DeviceCodeRequiredError) {
        // Google said yes and the account sent a code. Keep the credential in memory for the code step.
        setGoogleCredential(credential);
        setCodeFlow('google');
        setCodeTiming(err.timing);
        setCodeNotSent(err.timing.notSentReason);
        setCodeRun((n) => n + 1);
        goToStep('code');
        return;
      }
      trackAuth('auth_fail', {
        method: 'google',
        error_code:
          err instanceof SignInFailedError
            ? 'invalid_credentials'
            : err instanceof CodesUnavailableError
              ? 'unavailable'
              : err instanceof RateLimitError
                ? 'rate_limited'
                : 'network',
      });
      setFormError(
        err instanceof CodesUnavailableError
          ? 'Sign-in with Google is unavailable right now. Try again soon.'
          : err instanceof SignInFailedError
            ? 'We could not sign you in with Google. Use your email instead.'
            : 'Something went wrong. Try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    if (!address) return;
    setFormError(null);
    setIsSubmitting(true);
    try {
      const timing = await startPasswordReset(address);
      setEmail(address);
      setCodeFlow('reset');
      setCodeTiming(timing);
      setCodeNotSent(undefined);
      setCodeRun((n) => n + 1);
      trackAuth('auth_code_sent', { method: 'email_code', entry_point: 'reset' });
      goToStep('code');
    } catch (err) {
      trackAuth('auth_fail', { error_code: authErrorCode(err) });
      setFormError(
        err instanceof CodesUnavailableError
          ? 'Password reset is unavailable right now. Try again soon.'
          : err instanceof RateLimitError
            ? entryError(err)
            : 'We could not send a code. Try again.',
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerified = (proof: string) => {
    trackAuth('auth_code_verified', { method: 'email_code', entry_point: codeFlow });
    if (codeFlow === 'reset') {
      setResetProof(proof);
      goToStep('resetPassword');
    } else {
      setSignupProof(proof);
      goToStep('setPassword');
    }
  };

  // A wrong code stays on the step. A wrong password or a lock moves the user back to the password step.
  const verifyDeviceCode = async (code: string) => {
    try {
      const outcome = await completeDeviceLogin(email, devicePassword ?? '', code, remember);
      return outcome.ok
        ? { ok: true as const, proof: '' }
        : { ok: false as const, attemptsLeft: outcome.attemptsLeft };
    } catch (err) {
      if (err instanceof SignInFailedError) {
        goToStep('password');
        setLoginFailed(true);
        return { ok: false as const, attemptsLeft: null };
      }
      throw err;
    }
  };

  // A refused credential is an expired Google sign-in most of the time. The user starts again.
  const verifyGoogleCode = async (code: string) => {
    try {
      const outcome = await completeGoogleDeviceLogin(googleCredential ?? '', code, remember);
      return outcome.ok
        ? { ok: true as const, proof: '' }
        : { ok: false as const, attemptsLeft: outcome.attemptsLeft };
    } catch (err) {
      if (err instanceof SignInFailedError) {
        goToStep('email');
        setFormError('That Google sign-in timed out. Start again.');
        return { ok: false as const, attemptsLeft: null };
      }
      throw err;
    }
  };

  const handleGoogleDeviceVerified = () => {
    linkAnonToAccount();
    toast('Welcome back!');
    if (onSuccess) onSuccess();
    else router.push('/');
  };

  const handleDeviceVerified = () => {
    try {
      if (remember) localStorage.setItem(getRememberEmailKey(), email);
      else localStorage.removeItem(getRememberEmailKey());
    } catch {
      // ignore
    }
    toast('Welcome back!');
    if (onSuccess) onSuccess();
    else router.push('/');
  };

  const handleResetFailed = () => {
    setResetProof(null);
    goToStep('forgot');
    setFormError('That reset timed out. Start again.');
  };

  const handleResetDone = () => {
    setResetProof(null);
    goToStep('password');
    setNotice('Password updated. Sign in again.');
  };

  const handleSetPasswordFailed = (reason: SetPasswordFailure) => {
    trackAuth('auth_fail', {
      error_code: reason === 'invalid_proof' ? 'proof_expired' : 'unavailable',
    });
    setSignupProof(null);
    setPendingEmail(null);
    goToStep('email');
    setFormError(
      reason === 'invalid_proof'
        ? 'That sign-up timed out. Start again.'
        : 'We could not finish sign-up. Start again, or sign in.',
    );
  };

  const handleSignedIn = () => {
    trackAuth('auth_signup_done', { method: 'email_code', is_new_account: true });
    linkAnonToAccount();
    setSignupProof(null);
    toast('Welcome to Cribstop!');
    if (onSuccess) onSuccess();
    else router.push('/');
  };

  // The label floats, and the helper line shows, once the field has focus or a value.
  const emailRaised = emailFocused || email !== '';
  const emailChip = (
    <span className="break-words font-medium text-ink [overflow-wrap:anywhere]">{email}</span>
  );

  return (
    <div ref={rootRef} className="mx-auto w-full max-w-md">
      <div
        className={
          variant === 'modal'
            ? 'w-full p-6 sm:rounded-3xl sm:border sm:border-surface-border sm:bg-white sm:p-10 sm:shadow-card'
            : 'rounded-3xl border border-surface-border bg-white p-8 shadow-card sm:p-10'
        }
      >
        {/* TODO(dark-mode): bg-white, border-surface-border and text colours below are
            hardcoded for light mode — make them conditional (dark:bg-surface-alt etc.)
            when dark mode support is added. */}
        {reasonNotice && (
          <p
            role="status"
            className="mb-4 rounded-xl bg-brand-50 px-4 py-2.5 text-center text-sm font-medium text-ink"
          >
            {reasonNotice}
          </p>
        )}
        <h2
          ref={headingRef}
          tabIndex={-1}
          className="text-center font-display text-2xl font-bold tracking-tight"
        >
          {step === 'email' && 'Sign in or sign up'}
          {step === 'password' && 'Welcome back'}
          {step === 'code' && 'Check your email'}
          {step === 'setPassword' && 'Last step'}
          {step === 'forgot' && 'Reset your password'}
          {step === 'resetPassword' && 'Set a new password'}
        </h2>
        <p className="mt-2 text-center text-sm text-ink-muted empty:hidden">
          {step === 'password' && <>Enter your password for {emailChip}.</>}
          {/* One heading for every outcome, so it shows nothing about the account (#813). */}
          {step === 'code' && codeFlow === 'signup' && <>Enter the 6-digit code for {emailChip}.</>}
          {step === 'code' && codeFlow === 'reset' && (
            <>If an account exists for {emailChip}, we sent a 6-digit code.</>
          )}
          {step === 'code' && codeFlow === 'device' && (
            <>You are signing in on a new device. Enter the 6-digit code we sent to {emailChip}.</>
          )}
          {step === 'code' && codeFlow === 'google' && (
            <>You are signing in on a new device. Enter the 6-digit code we sent to your email.</>
          )}
          {step === 'setPassword' && <>Pick a password for {emailChip}.</>}
          {step === 'forgot' && "Enter your email and we'll send a code."}
          {step === 'resetPassword' && <>Pick a new password for {emailChip}.</>}
        </p>

        {step === 'email' && (
          <form onSubmit={handleEmailSubmit} className="mt-6 flex flex-col gap-4">
            <div>
              <div className="relative">
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="username"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="input-field h-14 pb-1 pt-5 placeholder:text-transparent focus:placeholder:text-ink-subtle"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onFocus={() => setEmailFocused(true)}
                  onBlur={() => setEmailFocused(false)}
                  aria-describedby={[
                    formError ? 'auth-email-error' : null,
                    emailRaised ? 'auth-email-help' : null,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
                <label
                  htmlFor="auth-email"
                  className={`pointer-events-none absolute left-4 text-ink-muted transition-all duration-150 ${
                    emailRaised ? 'top-1.5 text-xs' : 'top-1/2 -translate-y-1/2 text-sm'
                  }`}
                >
                  Email
                </label>
              </div>
              {/* Always in the layout, so focus and blur never change the modal height. Only opacity changes. */}
              <p
                id="auth-email-help"
                aria-hidden={!emailRaised}
                className={`mt-2 min-h-4 text-xs text-ink-muted transition-opacity duration-150 ${
                  emailRaised ? 'opacity-100' : 'opacity-0'
                }`}
              >
                We may send you a code to confirm your email.
              </p>
            </div>

            <div
              id="auth-email-error"
              aria-live="polite"
              className="empty:hidden text-center text-sm"
            >
              {formError && (
                <p role="alert" className="text-red-600">
                  {formError}
                </p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary min-h-11 w-full py-3"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? 'Please wait...' : 'Continue'}
            </button>

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-surface-border" />
              <span className="text-xs text-ink-subtle">or</span>
              <div className="h-px flex-1 bg-surface-border" />
            </div>

            <div className="grid grid-cols-1 gap-2">
              {googleClientId && (
                <GoogleSignInButton
                  clientId={googleClientId}
                  onCredential={handleGoogleCredential}
                />
              )}
              <button
                type="button"
                aria-label="Continue with Apple"
                title="Continue with Apple"
                className="btn-secondary min-h-11 gap-2 rounded-full px-2"
              >
                <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
                </svg>
                Apple
              </button>
            </div>

            <p className="text-center text-xs text-ink-muted">
              By continuing, you agree to our{' '}
              <Link
                href="/terms"
                className="inline-flex min-h-11 items-center font-medium text-brand hover:underline"
              >
                Terms of Service
              </Link>{' '}
              and{' '}
              <Link
                href="/privacy"
                className="inline-flex min-h-11 items-center font-medium text-brand hover:underline"
              >
                Privacy Policy
              </Link>
              .
            </p>
          </form>
        )}

        {step === 'password' && (
          <form onSubmit={handlePasswordSubmit} className="mt-6 flex flex-col gap-4">
            <input
              type="email"
              autoComplete="username"
              value={email}
              readOnly
              tabIndex={-1}
              aria-hidden="true"
              className="sr-only"
            />
            <div>
              <label
                htmlFor="auth-password"
                className="mb-1 block text-sm font-medium text-ink-muted"
              >
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  className="input-field min-h-11 pr-12"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-ink-subtle hover:text-ink"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="h-5 w-5 rounded border-surface-border text-brand focus:ring-brand"
                />
                Remember me
              </label>
              <button
                type="button"
                onClick={() => goToStep('forgot')}
                className={`${linkButton} text-sm`}
              >
                Forgot password?
              </button>
            </div>

            <button
              type="submit"
              className="btn-primary min-h-11 w-full py-3"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? 'Please wait...' : 'Sign in'}
            </button>

            <div aria-live="polite" className="empty:hidden text-center text-sm text-ink-muted">
              {loginFailed && (
                <p role="alert">We could not sign you in with that email and password.</p>
              )}
              {!loginFailed && notice && <p role="status">{notice}</p>}
            </div>
          </form>
        )}

        {step === 'code' && (
          <div className="mt-6">
            <AuthCodeStep
              key={codeRun}
              email={email}
              flow={codeFlow === 'reset' ? 'reset' : 'signup'}
              resendAfterSeconds={codeTiming.resendAfterSeconds}
              expiresInSeconds={codeTiming.expiresInSeconds}
              notSentReason={codeNotSent}
              onFunnel={(step) =>
                step.event === 'auth_code_sent'
                  ? trackAuth('auth_code_sent', { method: 'email_code', entry_point: codeFlow })
                  : trackAuth('auth_fail', { error_code: step.code })
              }
              onVerified={
                codeFlow === 'device'
                  ? handleDeviceVerified
                  : codeFlow === 'google'
                    ? handleGoogleDeviceVerified
                    : handleVerified
              }
              onChangeEmail={() =>
                goToStep(
                  codeFlow === 'reset' ? 'forgot' : codeFlow === 'device' ? 'password' : 'email',
                )
              }
              {...(codeFlow === 'device' || codeFlow === 'google'
                ? {
                    verify: codeFlow === 'google' ? verifyGoogleCode : verifyDeviceCode,
                    resend: () =>
                      codeFlow === 'google'
                        ? resendGoogleDeviceCode(googleCredential ?? '')
                        : resendDeviceCode(email, devicePassword ?? ''),
                    unavailableMessage: 'Sign-in codes are unavailable right now. Try again soon.',
                    focusOnMount: true,
                  }
                : {})}
            />
          </div>
        )}

        {step === 'setPassword' && signupProof && (
          <div className="mt-6">
            <AuthSetPasswordStep
              email={email}
              proof={signupProof}
              onDone={handleSignedIn}
              onFailed={handleSetPasswordFailed}
              onFunnelFail={(code) => trackAuth('auth_fail', { error_code: code })}
            />
          </div>
        )}

        {step === 'resetPassword' && resetProof && (
          <div className="mt-6">
            <AuthSetPasswordStep
              email={email}
              flow="reset"
              proof={resetProof}
              onDone={handleResetDone}
              onFailed={handleResetFailed}
            />
          </div>
        )}

        {step === 'forgot' && (
          <form onSubmit={handleForgotSubmit} className="mt-6 flex flex-col gap-4">
            <div>
              <label
                htmlFor="auth-reset-email"
                className="mb-1 block text-sm font-medium text-ink-muted"
              >
                Email
              </label>
              <input
                id="auth-reset-email"
                type="email"
                required
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                className="input-field min-h-11"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div aria-live="polite" className="empty:hidden text-center text-sm">
              {formError && (
                <p role="alert" className="text-red-600">
                  {formError}
                </p>
              )}
            </div>

            <button
              type="submit"
              className="btn-primary min-h-11 w-full py-3"
              disabled={isSubmitting}
              aria-busy={isSubmitting}
            >
              {isSubmitting ? 'Please wait...' : 'Send code'}
            </button>
          </form>
        )}

        {step === 'forgot' && (
          <p className="mt-6 text-center text-sm text-ink-muted">
            <button type="button" onClick={() => goToStep('email')} className={linkButton}>
              Back to sign in
            </button>
          </p>
        )}
      </div>
    </div>
  );
}
