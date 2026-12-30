import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlacePicker from './PlacePicker';
import { placeKeySchema } from '@services/contracts';

/** A body as `/api/listings/suggest` answers it. The picker reads these rows without a mapper. */
const BODY = {
  suggestions: [
    { kind: 'city', name: 'Silver Spring', city: 'Silver Spring', state: 'MD' },
    { kind: 'neighborhood', name: 'Capitol Hill', city: 'Washington', state: 'DC' },
    { kind: 'zip', name: '20910', city: 'Silver Spring', state: 'MD', zip: '20910' },
  ],
};

function Harness({ onKeys }: { onKeys: (keys: string[]) => void }) {
  const [keys, setKeys] = useState<string[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  return (
    <PlacePicker
      value={keys}
      labels={labels}
      onAdd={(place) => {
        const next = [...keys, place.key];
        setKeys(next);
        setLabels({ ...labels, [place.key]: place.label });
        onKeys(next);
      }}
      onRemove={() => undefined}
    />
  );
}

describe('PlacePicker', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('offers a city and a neighborhood from a real response and saves a valid key', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => BODY });
    global.fetch = fetchMock as unknown as typeof fetch;
    const onKeys = jest.fn();
    render(<Harness onKeys={onKeys} />);

    await userEvent.type(screen.getByRole('textbox'), 'silver');
    const city = await screen.findByRole('button', { name: 'Silver Spring, MD' });
    expect(
      screen.getByRole('button', { name: 'Capitol Hill, Washington, DC' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /20910/ })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/listings/suggest?q=silver');

    await userEvent.click(city);
    expect(onKeys).toHaveBeenCalledWith(['md|silver spring']);
    expect(placeKeySchema.safeParse('md|silver spring').success).toBe(true);
  });

  it('saves a neighborhood key that the contract accepts', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValue({ ok: true, json: async () => BODY }) as unknown as typeof fetch;
    const onKeys = jest.fn();
    render(<Harness onKeys={onKeys} />);
    await userEvent.type(screen.getByRole('textbox'), 'capitol');
    await userEvent.click(
      await screen.findByRole('button', { name: 'Capitol Hill, Washington, DC' }),
    );
    const key = onKeys.mock.calls[0][0][0] as string;
    expect(key).toBe('dc|washington|capitol hill');
    expect(placeKeySchema.safeParse(key).success).toBe(true);
  });

  it('says so when suggestions fail', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;
    render(<Harness onKeys={jest.fn()} />);
    await userEvent.type(screen.getByRole('textbox'), 'silver');
    expect(await screen.findByRole('status')).toHaveTextContent('not available');
  });
});
