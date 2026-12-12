import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, Finding, Service } from '../model';
import type { Data } from '../rovo/context';

vi.mock('@forge/resolver', () => ({ default: class { define() {} getDefinitions() {} } }));
vi.mock('../index', () => ({ loadForUser: vi.fn(), NO_ACCESS: '' }));
const { dashboardSummary } = await import('./resolver');

const svc = (id: string, name: string, teamName: string | null): Service => ({ id, name, jiraProjectKey: 'SEC', teamAri: teamName ? `ari:cloud:identity::team/${id}` : null, teamName, contactAccountId: null, exposure: 'public', criticality: 'high', revision: 1 });
const f = (id: string, serviceId: string, over: Partial<Finding> = {}) =>
  ({ id, componentId: `c-${serviceId}`, serviceId, packageRef: '', advisoryId: `GHSA-${id}`, cveId: null, summary: id, cvss: 7, cvssSource: 'vector', epss: null, kev: false, fixedVersion: null, priority: 'P2', score: 6, action: 'raise', reasons: [], status: 'open', firstSeen: '2026-12-11T00:00:00Z', lastSeen: '2026-12-12T00:00:00Z', resolvedAt: null, issueKey: 'SEC-1', acceptance: null, slaFrom: null, ...over }) as Finding;
const accept = (until: string) => ({ acceptance: { by: 'u', reason: 'Disabled by config', until, at: '' } });

const d: Data = {
  services: [svc('s1', 'Checkout', 'Team Pulse'), svc('s2', 'Search', null)],
  components: [
    { id: 'c-s1', name: 'lodash', ecosystem: 'npm', version: '1', serviceId: 's1' },
    { id: 'c-s2', name: 'axios', ecosystem: 'npm', version: '1', serviceId: 's2' },
  ],
  open: [
    f('late-p2', 's1', { firstSeen: '2026-12-01T00:00:00Z' }), // P2, 7-day SLA: due Dec 8, overdue
    f('late-p1', 's1', { priority: 'P1', firstSeen: '2026-12-01T00:00:00Z' }),
    f('fresh', 's2', { priority: 'P3' }),
    f('acc-soon', 's1', accept('2026-12-20')),
    f('acc-later', 's2', accept('2027-02-01')),
  ],
  settings: DEFAULT_SETTINGS,
  today: '2026-12-12',
};

describe('dashboardSummary', () => {
  it('counts active advisories, keeps accepted ones apart, and lists the most urgent overdue first', () => {
    const s = dashboardSummary(d, { team: null, service: null });
    expect(s).toMatchObject({ open: 3, overdue: 2, accepted: 2, byPriority: { P1: 1, P2: 1, P3: 1, P4: 0 } });
    expect(s.overdueTop.map((i) => i.id)).toEqual(['late-p1', 'late-p2']);
    expect(s.endingSoon.map((i) => i.id)).toEqual(['acc-soon']);
    expect(s.teams).toEqual([
      { team: 'Team Pulse', open: 2, P1: 1, P2: 1, P3: 0, P4: 0, overdue: 2, accepted: 1 },
      { team: 'No owning team', open: 1, P1: 0, P2: 0, P3: 1, P4: 0, overdue: 0, accepted: 1 },
    ]);
    expect(s.options).toEqual({ teams: ['Team Pulse'], services: ['Checkout', 'Search'] });
  });

  it('narrows to the team or service chosen in the settings', () => {
    expect(dashboardSummary(d, { team: 'Team Pulse', service: null })).toMatchObject({ open: 2, accepted: 1 });
    expect(dashboardSummary(d, { team: null, service: 'Search' })).toMatchObject({ open: 1, overdue: 0, accepted: 1 });
    expect(dashboardSummary(d, { team: 'Team Pulse', service: 'Search' }).open).toBe(0);
  });
});
