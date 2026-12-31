import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { trackEvent } from '@/lib/analytics';
import ConnectPlaceLink from './ConnectPlaceLink';

jest.mock('@/lib/analytics', () => ({ trackEvent: jest.fn() }));

const home = {
  status: 'Active' as const,
  neighborhood: 'Del Ray',
  city: 'Alexandria',
  state: 'VA',
};

afterEach(() => jest.clearAllMocks());

describe('ConnectPlaceLink (#1166)', () => {
  it('links to the neighborhood page when the home has a neighborhood', () => {
    render(<ConnectPlaceLink listing={home} />);
    expect(
      screen.getByRole('link', { name: 'What is new in Del Ray, Alexandria' }),
    ).toHaveAttribute('href', '/connect/alexandria-va/del-ray-neighborhood');
  });

  it('shows a name that the feed writes in capitals as a normal name', () => {
    render(<ConnectPlaceLink listing={{ ...home, neighborhood: 'FAIRFAX', city: 'MCLEAN' }} />);
    expect(screen.getByRole('link', { name: 'What is new in Fairfax, Mclean' })).toHaveAttribute(
      'href',
      '/connect/mclean-va/fairfax-neighborhood',
    );
  });

  it('links to the city page when there is no neighborhood', () => {
    render(<ConnectPlaceLink listing={{ ...home, neighborhood: null }} />);
    expect(screen.getByRole('link', { name: 'What is new in Alexandria, VA' })).toHaveAttribute(
      'href',
      '/connect/alexandria-va',
    );
  });

  it('shows no link for a home that is not active, so it never leads to a 404', () => {
    const { container } = render(<ConnectPlaceLink listing={{ ...home, status: 'Pending' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('uses only city, state and neighborhood, with no street address', () => {
    const withheld = { ...home, address: null, latitude: null, longitude: null };
    const { container } = render(<ConnectPlaceLink listing={withheld} />);
    expect(container.textContent).toBe('What is new in Del Ray, Alexandria');
    expect(container.textContent).not.toMatch(/\d/);
  });

  it('sends one fixed analytics event with no address', async () => {
    render(<ConnectPlaceLink listing={home} />);
    await userEvent.click(screen.getByRole('link'));
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('ui_click', {
      surface: 'detail',
      props: { element_id: 'connect_place_link' },
    });
  });
});
