import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { loadProfessional } from '@/lib/api/services-server';
import { briefHref } from '@/lib/services/brief';
import { SERVICE_CATEGORIES } from '@/lib/services/categories';
import { labelOfPlaceKey } from '@/lib/services/places';

interface Props {
  params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const state = await loadProfessional((await params).id);
  if (state.status !== 'ready') return { title: 'Professional', robots: { index: false } };
  const { businessName, about } = state.profile;
  return {
    title: businessName,
    description: Array.from(about).slice(0, 160).join(''),
    alternates: { canonical: `/services/pro/${state.profile.id}` },
  };
}

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

export default async function ProfessionalPage({ params }: Props) {
  const state = await loadProfessional((await params).id);
  if (state.status === 'not-found') notFound();
  if (state.status === 'error') {
    return (
      <div className="page-gutter mx-auto max-w-3xl py-12">
        <h1 className="text-2xl font-bold text-ink">We could not load this page</h1>
        <p className="mt-3 text-ink-muted">Please try again in a moment.</p>
      </div>
    );
  }

  const p = state.profile;
  const categories = p.categories.flatMap((id) => {
    const found = SERVICE_CATEGORIES.find((c) => c.id === id);
    return found ? [found] : [];
  });
  const license = p.license;
  const licenseLine = license
    ? [license.type, license.number && `No. ${license.number}`, license.state]
        .filter(Boolean)
        .join(', ')
    : null;

  return (
    <div className="min-h-screen bg-white">
      <article className="page-gutter mx-auto max-w-3xl py-10 sm:py-14">
        <h1 className="text-3xl font-bold text-ink">{p.businessName}</h1>
        {categories.length > 0 && (
          <p className="mt-1 text-ink-muted">{categories.map((c) => c.label).join(', ')}</p>
        )}

        <section aria-labelledby="pro-about" className="mt-8">
          <h2 id="pro-about" className="text-lg font-semibold text-ink">
            About
          </h2>
          <p className="mt-2 whitespace-pre-line text-ink">{p.about}</p>
        </section>

        <section aria-labelledby="pro-places" className="mt-8">
          <h2 id="pro-places" className="text-lg font-semibold text-ink">
            Places served
          </h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {p.servicePlaces.map((key) => (
              <li key={key} className="rounded-full bg-surface-soft px-3 py-1 text-sm text-ink">
                {labelOfPlaceKey(key)}
              </li>
            ))}
          </ul>
        </section>

        {(licenseLine || p.website) && (
          <section aria-labelledby="pro-details" className="mt-8">
            <h2 id="pro-details" className="text-lg font-semibold text-ink">
              Details
            </h2>
            <dl className="mt-2 space-y-2 text-ink">
              {licenseLine && (
                <div>
                  <dt className="text-sm text-ink-muted">License given by the professional</dt>
                  <dd>{licenseLine}</dd>
                </div>
              )}
              {p.licenseChecked && (
                <div>
                  <dt className="text-sm text-ink-muted">Checked by Cribstop staff</dt>
                  <dd>
                    {formatDate(p.licenseChecked.checkedOn)} against {p.licenseChecked.register}. A
                    license can change after this date. Check it again before you hire.
                  </dd>
                </div>
              )}
              {p.website && (
                <div>
                  <dt className="text-sm text-ink-muted">Website</dt>
                  <dd>
                    <a
                      href={p.website}
                      rel="noopener noreferrer nofollow"
                      className="text-brand underline"
                    >
                      {p.website}
                    </a>
                  </dd>
                </div>
              )}
            </dl>
          </section>
        )}

        <section
          aria-labelledby="pro-brief"
          className="mt-10 rounded-xl border border-surface-border p-5"
        >
          <h2 id="pro-brief" className="text-lg font-semibold text-ink">
            Start a home brief
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            A brief tells this professional what the job is. You read it before you send it.
          </p>
          <ul className="mt-3 flex flex-wrap gap-3">
            {categories.map((c) => (
              <li key={c.id}>
                <Link
                  href={briefHref(c.id, p.id)}
                  className="btn-secondary inline-flex min-h-11 items-center"
                >
                  Send a home brief for {c.label.toLowerCase()}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </article>
    </div>
  );
}
