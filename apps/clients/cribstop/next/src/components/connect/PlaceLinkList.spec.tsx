import { render, screen, within } from '@testing-library/react';
import PlaceLinkList from './PlaceLinkList';

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));

describe('PlaceLinkList (#1076)', () => {
  it('lists links in the given order with counts', () => {
    render(
      <PlaceLinkList
        heading="Neighborhoods in Alexandria"
        note="Ordered by active listing count, then by name."
        navLabel="Neighborhoods"
        links={{
          status: 'ok',
          links: [
            {
              key: 'a',
              name: 'Del Ray',
              detail: null,
              count: 12,
              path: '/connect/alexandria-va/del-ray-neighborhood',
            },
            {
              key: 'b',
              name: 'Old Town',
              detail: 'Alexandria, VA',
              count: 1,
              path: '/connect/alexandria-va/old-town-neighborhood',
            },
          ],
        }}
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Neighborhoods' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/connect/alexandria-va/del-ray-neighborhood',
      '/connect/alexandria-va/old-town-neighborhood',
    ]);
    expect(within(nav).getByText('12 active listings')).toBeInTheDocument();
    expect(within(nav).getByText('1 active listing')).toBeInTheDocument();
  });

  it('shows a retry, not an empty list, when the read failed', () => {
    render(
      <PlaceLinkList
        heading="Neighborhoods"
        note=""
        navLabel="Neighborhoods"
        links={{ status: 'failed' }}
      />,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('We could not load this list.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('renders nothing for a read that found no place', () => {
    const { container } = render(
      <PlaceLinkList
        heading="Neighborhoods"
        note=""
        navLabel="Neighborhoods"
        links={{ status: 'ok', links: [] }}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
