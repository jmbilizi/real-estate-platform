'use client';

import { Check } from 'lucide-react';
import { BRAND } from '@/lib/brand';
import { useWaitlist } from '@/lib/useWaitlist';

const PILLAR = BRAND.pillars.connect;

/** The Connect waitlist button, shared by `/connect` and every place page. */
export default function ConnectWaitlist() {
  const { ready, isJoined, isBusy, toggle } = useWaitlist();
  const joined = isJoined('connect');
  const busy = isBusy('connect');

  return (
    <div>
      <button
        type="button"
        className={`${joined ? 'btn-secondary' : 'btn-primary'} min-h-11 w-full sm:w-auto`}
        disabled={!ready || busy}
        aria-pressed={joined}
        onClick={() => toggle('connect')}
      >
        {joined ? (
          <>
            <Check className="mr-2 h-4 w-4" aria-hidden="true" />
            You&apos;re on the list
          </>
        ) : (
          'Join the Waitlist'
        )}
      </button>
      {joined && (
        <p className="mt-3 text-sm text-ink-muted">Tap the button again to leave the list.</p>
      )}
      <p className="mt-4 max-w-md text-xs text-ink-muted">
        You need an account. We use your account email only to tell you when {PILLAR} opens. You can
        leave the list at any time.
      </p>
    </div>
  );
}
