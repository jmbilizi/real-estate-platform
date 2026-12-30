import { NextResponse } from 'next/server';
import { loadProfessional } from '@/lib/api/services-server';

/** One public profile for the brief page. It carries no credential and holds no personal text. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const state = await loadProfessional((await params).id);
  if (state.status === 'ready') return NextResponse.json(state.profile);
  const status = state.status === 'not-found' ? 404 : 503;
  return NextResponse.json(
    { error: { code: state.status, message: 'Not available.' } },
    { status },
  );
}
