import { REPORTS_TO_HIDE } from '@social/contracts';
import { shouldHide } from './reports';

describe('when a report hides content', () => {
  it('hides at once for a housing discrimination report', () => {
    expect(shouldHide('housing_discrimination', 1)).toBe(true);
  });

  it.each(['harassment', 'private_information', 'spam', 'danger', 'other'] as const)(
    'keeps content for one or two %s reports and hides at three',
    (reason) => {
      expect(shouldHide(reason, 1)).toBe(false);
      expect(shouldHide(reason, REPORTS_TO_HIDE - 1)).toBe(false);
      expect(shouldHide(reason, REPORTS_TO_HIDE)).toBe(true);
    },
  );

  it('counts three reports with mixed reasons', () => {
    expect(REPORTS_TO_HIDE).toBe(3);
    expect(shouldHide('spam', 3)).toBe(true);
  });
});
