import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, Finding, Service } from '../model';
import type { Data } from '../rovo/context';

const canAccept = vi.fn();
vi.mock('../acceptance', () => ({ canAccept: (...a: unknown[]) => canAccept(...a), acceptRisk: vi.fn(), revokeRisk: vi.fn() }));
vi.mock('../store', () => ({ getDecisions: vi.fn() }));
vi.mock('@forge/resolver', () => ({ default: class { define() {} getDefinitions() {} } }));
let data: Data;
vi.mock('../index', () => ({ load: async () => data }));

const { authorize, panelView } = await import('./resolver');

const service: Service = { id: 's1', name: 'Checkout API', jiraProjectKey: 'SEC', teamAri: 'ari:cloud:identity::team/t', teamName: 'Team Pulse', contactAccountId: 'acc-c', exposure: 'public', criticality: 'high', revision: 1 };
const f = (id: string, issueKey: string | null, over: Partial<Finding> = {}) =>
  ({ id, componentId: 'c1', serviceId: 's1', packageRef: '', advisoryId: `GHSA-${id}`, cveId: null, summary: id, cvss: 7, cvssSource: 'vector', epss: null, kev: false, fixedVersion: null, priority: 'P2', score: 6, action: 'raise', reasons: [], status: 'open', firstSeen: '2026-12-10T00:00:00Z', lastSeen: '2026-12-11T00:00:00Z', resolvedAt: null, issueKey, acceptance: null, slaFrom: null, ...over }) as Finding;

beforeEach(() => {
  data = { services: [service], components: [{ id: 'c1', name: 'lodash', ecosystem: 'npm', version: '4.17.15', serviceId: 's1' }], open: [f('a', 'SEC-1'), f('b', 'SEC-1'), f('x', 'SEC-9')], settings: DEFAULT_SETTINGS, today: '2026-12-11' };
  canAccept.mockReset().mockResolvedValue(true);
});

describe('issue panel', () => {
  it('shows only the findings of this issue, with ownership and relevant prior decisions', () => {
    const decisions = {
      at: '',
      terms: { advisories: [], package: null },
      candidates: [
        { ref: 'confluence:1', title: 'ADR-7', url: 'https://x/1', source: 'confluence', status: null, updated: null, excerpt: '' },
        { ref: 'confluence:2', title: 'Unrelated', url: 'https://x/2', source: 'confluence', status: null, updated: null, excerpt: '' },
      ],
      judgement: {
        candidates: [
          { ref: 'confluence:1', relevant: true, decision: 'mitigated', summary: 'Lookups disabled' },
          { ref: 'confluence:2', relevant: false, decision: 'unrelated', summary: '' },
        ],
        recommendation: { action: 'review', reason: 'Only one advisory is covered' },
      },
    } as never;
    const v = panelView(data, 'SEC-1', decisions, false);
    if (!v.tracked) throw new Error('expected tracked');
    expect(v.rows.map((r) => r.id)).toEqual(['a', 'b']);
    expect(v.service).toEqual({ name: 'Checkout API', team: 'Team Pulse', contactAccountId: 'acc-c' });
    expect(v.decisions?.records).toEqual([{ title: 'ADR-7', url: 'https://x/1', decision: 'mitigated', summary: 'Lookups disabled' }]);
    expect(v.decisions?.recommendation).toContain('Only one advisory is covered');
    expect(panelView(data, 'OTHER-1', null, true)).toEqual({ tracked: false });
  });

  it('accepts or revokes only findings tracked by this issue, for people allowed to', async () => {
    await expect(authorize({ ids: ['a', 'b'] }, { accountId: 'u' }, 'SEC-1')).resolves.toEqual(['a', 'b']);
    await expect(authorize({ ids: ['a', 'x'] }, { accountId: 'u' }, 'SEC-1')).rejects.toThrow('not tracked by this issue');
    await expect(authorize({ ids: 'a' }, { accountId: 'u' }, 'SEC-1')).rejects.toThrow('not tracked by this issue');
    data.open[0] = f('a', 'SEC-1', { acceptance: { by: 'u', at: '2026-12-01', until: '2026-12-31', reason: 'mitigated by config' } });
    await expect(authorize({ ids: ['a'] }, { accountId: 'u' }, 'SEC-1', true)).rejects.toThrow('already accepted');
    await expect(authorize({ ids: ['a'] }, { accountId: 'u' }, 'SEC-1')).resolves.toEqual(['a']);
    canAccept.mockResolvedValue(false);
    await expect(authorize({ ids: ['a'] }, { accountId: 'u' }, 'SEC-1')).rejects.toThrow('Only members of Team Pulse');
  });
});
