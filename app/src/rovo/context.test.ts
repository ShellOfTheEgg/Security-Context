import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, Finding, InventoryComponent, Service } from '../model';
import { Data, isAdvisoryId, matchComponents, openRisks, restrictTo, securityContext } from './context';

const service = (id: string, name: string, teamName: string | null): Service => ({
  id,
  name,
  jiraProjectKey: 'SEC',
  teamAri: teamName ? `ari:cloud:identity::team/${id}` : null,
  teamName,
  contactAccountId: null,
  exposure: 'public',
  criticality: 'high',
  revision: 1,
});
const comp = (id: string, name: string, serviceId: string, version = '1.0.0'): InventoryComponent => ({ id, name, ecosystem: 'npm', version, serviceId });
const finding = (id: string, componentId: string, serviceId: string, over: Partial<Finding> = {}): Finding => ({
  id,
  componentId,
  serviceId,
  packageRef: '',
  advisoryId: `GHSA-${id}`,
  cveId: null,
  summary: id,
  cvss: 7,
  cvssSource: 'vector',
  epss: null,
  kev: false,
  fixedVersion: '1.0.5',
  priority: 'P2',
  score: 6,
  action: 'raise',
  reasons: ['CVSS 7.0'],
  status: 'open',
  firstSeen: '2026-12-01T00:00:00Z',
  lastSeen: '2026-12-11T00:00:00Z',
  resolvedAt: null,
  issueKey: 'SEC-1',
  acceptance: null,
  slaFrom: null,
  ...over,
});

const data: Data = {
  services: [service('s1', 'Checkout API', 'Team Pulse'), service('s2', 'Search', 'Platform')],
  components: [comp('c1', 'lodash', 's1', '4.17.15'), comp('c2', 'org.apache.logging.log4j:log4j-core', 's2', '2.14.1'), comp('c3', 'lodash', 's2', '4.17.21')],
  open: [
    finding('a', 'c1', 's1', { cveId: 'CVE-2020-8203', fixedVersion: '4.17.19' }), // P2 seen Dec 1, 7-day SLA: due Dec 8, overdue
    finding('b', 'c2', 's2', { cveId: 'CVE-2021-44228', priority: 'P1', kev: true, firstSeen: '2026-12-11T00:00:00Z', fixedVersion: '2.15.0', issueKey: 'SEC-2' }),
  ],
  settings: DEFAULT_SETTINGS,
  today: '2026-12-11',
};

describe('matching', () => {
  it('recognizes advisory ids and matches packages exactly, by Maven artifact, then by substring', () => {
    expect(isAdvisoryId('CVE-2021-44228')).toBe(true);
    expect(isAdvisoryId('GHSA-jfh8-c2jp-5v3q')).toBe(true);
    expect(isAdvisoryId('lodash')).toBe(false);
    expect(matchComponents('LODASH', data.components).map((c) => c.id)).toEqual(['c1', 'c3']);
    expect(matchComponents('log4j-core', data.components).map((c) => c.id)).toEqual(['c2']);
    expect(matchComponents('log4j', data.components).map((c) => c.id)).toEqual(['c2']);
    expect(matchComponents('lo', data.components)).toEqual([]); // too short to guess
  });
});

describe('securityContext', () => {
  it('answers a CVE with only the affected components, owner, due date and issue', () => {
    const r = securityContext('cve-2021-44228', data);
    expect(r.inInventory).toBe(true);
    if (!r.inInventory) return;
    expect(r.components).toHaveLength(1);
    expect(r.components[0]).toMatchObject({ package: 'npm:org.apache.logging.log4j:log4j-core@2.14.1', service: { name: 'Search', owningTeam: 'Platform' }, jiraIssues: ['SEC-2'] });
    expect(r.components[0].findings[0]).toMatchObject({ priority: 'P1', knownExploited: true, due: '2026-12-13', overdue: false });
  });

  it('answers a package across services, including a clean one, with the upgrade and overdue flag', () => {
    const r = securityContext('lodash', data);
    if (!r.inInventory) throw new Error('expected a match');
    expect(r.components.map((c) => c.openAdvisories)).toEqual([1, 0]);
    expect(r.components[0].upgrade).toEqual({ to: '4.17.19', crossesMajorVersion: false, advisoriesWithoutFix: 0 });
    expect(r.components[0].findings[0]).toMatchObject({ due: '2026-12-08', overdue: true });
    expect(r.components[1].upgrade).toBeNull();
  });

  it('says plainly when nothing matches, without claiming the advisory is harmless', () => {
    const cve = securityContext('CVE-2099-0001', data);
    expect(cve).toMatchObject({ inInventory: false });
    expect(JSON.stringify(cve)).toContain('not affected');
    expect(JSON.stringify(securityContext('left-pad', data))).toContain('not in the inventory');
  });
});

describe('openRisks', () => {
  it('lists overdue first, then by priority, with filters', () => {
    const all = openRisks({}, data);
    expect(all).toMatchObject({ total: 2, overdue: 1 });
    expect(all.items.map((i) => i.cve)).toEqual(['CVE-2020-8203', 'CVE-2021-44228']);
    expect(openRisks({ team: 'pulse' }, data).total).toBe(1);
    expect(openRisks({ priority: 'p1' }, data).items[0].service).toBe('Search');
    expect(openRisks({ service: 'nothing' }, data).total).toBe(0);
  });
});

describe('accepted risks in Rovo answers', () => {
  it('counts accepted findings separately and never calls them overdue', () => {
    const acc = { by: 'u', reason: 'Mitigated by config', until: '2027-01-31', at: '' };
    const d = { ...data, open: data.open.map((f) => (f.id === 'a' ? { ...f, acceptance: acc } : f)) };
    const r = openRisks({}, d);
    expect(r).toMatchObject({ total: 1, overdue: 0, riskAccepted: 1 });
    const ctx = securityContext('lodash', d);
    if (!ctx.inInventory) throw new Error('expected a match');
    expect(ctx.components[0].findings[0]).toMatchObject({ overdue: false, riskAccepted: { until: '2027-01-31' } });
  });
});

describe('restrictTo', () => {
  it('keeps only services in browsable projects, with their components and findings', () => {
    const d = { ...data, services: [data.services[0], { ...data.services[1], jiraProjectKey: 'HIDDEN' }] };
    const r = restrictTo(d, new Set(['SEC']));
    expect(r.services.map((s) => s.name)).toEqual(['Checkout API']);
    expect(r.components.map((c) => c.id)).toEqual(['c1']);
    expect(r.open.map((f) => f.id)).toEqual(['a']);
    expect(JSON.stringify(securityContext('CVE-2021-44228', r))).toContain('services you can see');
  });
});
