/** `gone` means the Property API says the home no longer displays. An outage throws instead. */
export interface HomeLineRead {
  state: 'shown' | 'gone';
  title?: string;
}

export async function getHomeLine(homeId: string, signal?: AbortSignal): Promise<HomeLineRead> {
  const res = await fetch(`/api/properties/${encodeURIComponent(homeId)}/line`, {
    signal,
    cache: 'no-store',
  });
  if (!res.ok) throw new Error(`Home line answered ${res.status}`);
  return (await res.json()) as HomeLineRead;
}
