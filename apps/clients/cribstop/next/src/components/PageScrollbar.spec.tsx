import { act, fireEvent, render } from '@testing-library/react';
import PageScrollbar from './PageScrollbar';

const root = document.documentElement;

function setPage(scrollHeight: number, innerHeight = 800) {
  Object.defineProperty(root, 'scrollHeight', { configurable: true, value: scrollHeight });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight });
}

function thumb(container: HTMLElement) {
  return container.querySelector<HTMLElement>('.page-scrollbar')!;
}

describe('PageScrollbar', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    root.style.setProperty('--navbar-h', '65px');
    root.style.overflowY = '';
    window.scrollY = 0;
  });
  afterEach(() => {
    jest.useRealTimers();
    root.style.removeProperty('--navbar-h');
  });

  it('shows no bar when the page fits the window', () => {
    setPage(800);
    const { container } = render(<PageScrollbar />);
    expect(thumb(container).style.display).toBe('none');
  });

  it('starts the track below the header and sizes the thumb to the visible share', () => {
    setPage(1600);
    const { container } = render(<PageScrollbar />);
    const el = thumb(container);
    // Track 735px, half the page visible.
    expect(el.style.height).toBe('367.5px');
    expect(el.style.transform).toBe('translateY(65px)');
  });

  it('shows on scroll and fades out after the delay', () => {
    setPage(1600);
    const { container } = render(<PageScrollbar />);
    const el = thumb(container);
    expect(el.className).toContain('opacity-0');

    act(() => {
      fireEvent.scroll(window);
    });
    expect(el.className).toContain('opacity-100');

    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(el.className).toContain('opacity-0');
  });

  it('hides while a dialog locks the page', () => {
    setPage(1600);
    // `lockScroll` sets the `overflow` shorthand. jsdom does not expand it into `overflowY`.
    root.style.overflowY = 'hidden';
    const { container } = render(<PageScrollbar />);
    expect(thumb(container).style.display).toBe('none');
  });

  it('is hidden from assistive technology', () => {
    setPage(1600);
    const { container } = render(<PageScrollbar />);
    expect(thumb(container).getAttribute('aria-hidden')).toBe('true');
  });
});
