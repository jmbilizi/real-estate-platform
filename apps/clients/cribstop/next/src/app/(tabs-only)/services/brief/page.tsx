import { Suspense } from 'react';
import type { Metadata } from 'next';
import BriefClient from './BriefClient';

export const metadata: Metadata = {
  title: 'Home brief',
  description: 'Fill in a brief about your home and the job. Copy it or print it.',
  robots: { index: false },
};

export default function HomeBriefPage() {
  return (
    <Suspense fallback={null}>
      <BriefClient />
    </Suspense>
  );
}
