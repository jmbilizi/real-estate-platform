import { fireEvent, render } from '@testing-library/react';
import { useUnsavedWarning } from './useUnsavedWarning';

function Page({ dirty }: { dirty: boolean }) {
  useUnsavedWarning(dirty);
  return <a href="/elsewhere">Leave</a>;
}

describe('useUnsavedWarning', () => {
  afterEach(() => jest.restoreAllMocks());

  it('asks before a link inside the app is followed, and stops it on cancel', () => {
    const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
    const { getByText } = render(<Page dirty />);
    const proceeded = fireEvent.click(getByText('Leave'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(proceeded).toBe(false);
  });

  it('lets the link go when the person agrees', () => {
    jest.spyOn(window, 'confirm').mockReturnValue(true);
    const { getByText } = render(<Page dirty />);
    expect(fireEvent.click(getByText('Leave'))).toBe(true);
  });

  it('asks nothing when the text is saved, and sets the unload prompt only when dirty', () => {
    const confirm = jest.spyOn(window, 'confirm');
    const { getByText, rerender } = render(<Page dirty={false} />);
    fireEvent.click(getByText('Leave'));
    expect(confirm).not.toHaveBeenCalled();
    const clean = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    rerender(<Page dirty />);
    const dirtyEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEvent);
    expect(dirtyEvent.defaultPrevented).toBe(true);
  });
});
