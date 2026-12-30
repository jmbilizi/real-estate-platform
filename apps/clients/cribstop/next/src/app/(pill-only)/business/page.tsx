import Link from 'next/link';
import { BRAND } from '@/lib/brand';

const STEPS = [
  {
    title: 'Make your profile',
    description:
      'Add your business name, what you do, the places you serve and, if you have one, your license.',
  },
  {
    title: 'Staff review it',
    description:
      'Staff read each profile before it goes public. You see their decision on the form.',
  },
  {
    title: 'Appear in the list',
    description:
      'A published profile shows in the list for its categories and places. The order changes each day. A place in the list cannot be bought.',
  },
] as const;

/** The business page of the Services side (#1079). It links to the profile form. */
export default function BusinessPage() {
  return (
    <div className="page-gutter mx-auto max-w-3xl py-12">
      <h1 className="font-display text-3xl font-bold tracking-tight">Business</h1>
      <p className="mt-3 text-lg leading-relaxed text-ink-muted">
        Make a profile for your home-service business on {BRAND.siteName}. Homeowners can read it
        before they send a request.
      </p>

      <ol className="mt-8 grid gap-4 sm:grid-cols-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="flex flex-col gap-2 rounded-2xl bg-surface-alt p-5">
            <span className="text-sm font-semibold text-brand-700">Step {i + 1}</span>
            <h2 className="text-base font-semibold">{step.title}</h2>
            <p className="text-sm leading-relaxed text-ink-muted">{step.description}</p>
          </li>
        ))}
      </ol>

      <div className="mt-10">
        <Link href="/business/profile" className="btn-primary min-h-11">
          Make your profile
        </Link>
        <p className="mt-3 text-sm text-ink-muted">
          You need an account. Staff review every profile.
        </p>
      </div>
    </div>
  );
}
