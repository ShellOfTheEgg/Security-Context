import { describe, expect, it } from 'vitest';
import type { Finding } from '../model';
import { expireAcceptances } from './scan';

const f = (until: string | null) => ({ id: until ?? 'none', acceptance: until ? { by: 'u', reason: 'r', until, at: '' } : null, slaFrom: null }) as Finding;

describe('expireAcceptances', () => {
  it('ends acceptances whose last day has passed and restarts the SLA the day after', () => {
    const list = [f('2026-12-10'), f('2026-12-11'), f(null)];
    const expired = expireAcceptances(list, '2026-12-11');
    expect(expired.map((x) => x.id)).toEqual(['2026-12-10']);
    expect(list[0]).toMatchObject({ acceptance: null, slaFrom: '2026-12-11T00:00:00.000Z' });
    expect(list[1].acceptance?.until).toBe('2026-12-11');
  });
});
