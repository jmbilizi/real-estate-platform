import { getCategory, SERVICE_CATEGORIES } from './categories';

describe('SERVICE_CATEGORIES', () => {
  it('lists the ten home-work categories in order', () => {
    expect(SERVICE_CATEGORIES.map((c) => c.id)).toEqual([
      'movers',
      'cleaning',
      'handyman',
      'plumbing',
      'electrical',
      'heating-cooling',
      'roofing',
      'painting',
      'landscaping',
      'general-contractor',
    ]);
  });

  it('gives each category 3 to 5 questions with unique ids', () => {
    for (const c of SERVICE_CATEGORIES) {
      expect(c.questions.length).toBeGreaterThanOrEqual(3);
      expect(c.questions.length).toBeLessThanOrEqual(5);
      expect(new Set(c.questions.map((q) => q.id)).size).toBe(c.questions.length);
      for (const q of c.questions)
        if (q.kind === 'choice') expect(q.options?.length).toBeGreaterThan(0);
    }
  });

  it('has no settlement-service category and no protected-class question', () => {
    const text = JSON.stringify(SERVICE_CATEGORIES).toLowerCase();
    expect(text).not.toMatch(/lender|mortgage|title|insurance|attorney|appraiser|inspector/);
    expect(text).not.toMatch(/family|children|kids|age\b|disab|religio|household|senior|elderly/);
  });

  it('finds a category by id and returns null for an unknown one', () => {
    expect(getCategory('roofing')?.label).toBe('Roofing');
    expect(getCategory('lender')).toBeNull();
    expect(getCategory(null)).toBeNull();
  });
});

describe('the ids of @services/contracts', () => {
  it('equal the ids of SERVICE_CATEGORIES, in the same order', () => {
    const { SERVICE_CATEGORY_IDS } = require('@services/contracts') as {
      SERVICE_CATEGORY_IDS: readonly string[];
    };
    expect([...SERVICE_CATEGORY_IDS]).toEqual(SERVICE_CATEGORIES.map((c) => c.id));
  });
});
