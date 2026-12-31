import type { ReadClient } from '../listings/repository';
import { listHomePlans } from './store';

/** The list reads the tasks of every plan in one query (#1092). */

const plan = (n: number, intent: 'buy' | 'rent', state: string) => ({
  id: `0190a000-0000-7000-8000-0000000000a${n}`,
  home_id: `0190a000-0000-7000-8000-0000000000b${n}`,
  intent,
  state,
  stage: null,
  move_date: null,
  created_at: new Date('2026-12-01T00:00:00Z'),
  updated_at: new Date('2026-12-01T00:00:00Z'),
});

const task = (planId: string, id: string, pos: number) => ({
  plan_id: planId,
  id,
  kind: 'template',
  stage: 'looking',
  title: id,
  detail: null,
  source_url: null,
  service_slug: null,
  done: false,
  hidden: false,
  pos,
});

describe('listHomePlans (#1092)', () => {
  it('makes two queries at any number of plans, and keeps each plan’s own tasks', async () => {
    const plans = [plan(1, 'buy', 'MD'), plan(2, 'rent', 'VA'), plan(3, 'buy', 'DC')];
    const texts: string[] = [];
    const db: ReadClient = {
      query: <T>(text: string) => {
        texts.push(text);
        const rows = text.includes('FROM home_plans WHERE account_id')
          ? plans
          : [
              task(plans[1]!.id, 'b', 2),
              task(plans[0]!.id, 'a', 1),
              task(plans[2]!.id, 'c', 3),
              task(plans[0]!.id, 'a2', 5),
            ];
        return Promise.resolve({ rows: rows as T[] } as never);
      },
    };

    const result = await listHomePlans(db, 'account');

    expect(texts).toHaveLength(2);
    expect(texts[1]).toContain('ANY($1::uuid[])');
    expect(result.map((p) => p.tasks.map((t) => t.id))).toEqual([['a', 'a2'], ['b'], ['c']]);
  });

  it('makes one query when the account has no plan', async () => {
    const texts: string[] = [];
    const db: ReadClient = {
      query: <T>(text: string) => {
        texts.push(text);
        return Promise.resolve({ rows: [] as T[] } as never);
      },
    };
    expect(await listHomePlans(db, 'account')).toEqual([]);
    expect(texts).toHaveLength(1);
  });
});
