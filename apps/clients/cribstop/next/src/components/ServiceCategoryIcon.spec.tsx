import { render } from '@testing-library/react';
import { DEFAULT_ICON, iconFor } from './ServiceCategoryIcon';

describe('iconFor', () => {
  it('draws a known name and gives the default for an unknown one', () => {
    expect(iconFor('leaf')).not.toBe(DEFAULT_ICON);
    expect(iconFor('tool')).toBe(iconFor('wrench'));
    expect(iconFor('no-such-icon')).toBe(DEFAULT_ICON);
    expect(iconFor('constructor')).toBe(DEFAULT_ICON);
    expect(iconFor('')).toBe(DEFAULT_ICON);
  });

  it('renders an icon that screen readers skip', () => {
    const Icon = iconFor('no-such-icon');
    const { container } = render(<Icon aria-hidden="true" />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});
