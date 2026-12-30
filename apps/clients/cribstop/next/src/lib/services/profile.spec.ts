import { PROFILE_STATES } from '@services/contracts';
import { canSubmit, isEditable, stateCopy } from './profile';

describe('stateCopy', () => {
  it.each(PROFILE_STATES)('reads %s in plain words with a next step', (state) => {
    for (const isPublic of [false, true]) {
      const copy = stateCopy(state, isPublic);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.body.length).toBeGreaterThan(0);
      expect(copy.next.length).toBeGreaterThan(0);
      expect(JSON.stringify(copy)).not.toMatch(/verified|insured|best|top/i);
    }
  });
  it('says a waiting change keeps the approved version public', () => {
    expect(stateCopy('submitted', true).body).toMatch(/last approved version stays public/);
    expect(stateCopy('submitted', false).title).toBe('Waiting for staff');
  });
  it('locks the form only while staff decide, and submits from three states', () => {
    expect(PROFILE_STATES.filter((s) => !isEditable(s))).toEqual(['submitted']);
    expect(PROFILE_STATES.filter(canSubmit)).toEqual(['draft', 'changes_requested', 'unpublished']);
  });
});
