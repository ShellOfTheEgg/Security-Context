import { describe, expect, it } from 'vitest';
import { renderDigest, weekStart } from './digest';
import { DEFAULT_SETTINGS, Finding, InventoryComponent, Service } from './model';
import type { Data } from './rovo/context';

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
const comp = (id: string, name: string, serviceId: string): InventoryComponent => ({ id, name, ecosystem: 'npm', version: '1.0.0', serviceId });
const f = (id: string, over: Partial<Finding>): Finding => ({
  id,
  componentId: 'c1',
  serviceId: 's1',
  packageRef: 'npm:pkg@1.0.0',
  advisoryId: `GHSA-${id}`,
  cveId: null,
  summary: id,
  cvss: 7,
  cvssSource: 'vector',
  epss: null,
  kev: false,
  fixedVersion: null,
  priority: 'P2',
  score: 6,
  action: 'raise',
  reasons: [],
  status: 'open',
  firstSeen: '2026-12-01T00:00:00Z',
  lastSeen: '2026-12-11T00:00:00Z',
  resolvedAt: null,
  issueKey: 'SEC-1',
  acceptance: null,
  slaFrom: null,
  ...over,
});
const now = new Date('2026-12-11T12:00:00Z'); // a Friday
const data: Data = {
  services: [service('s1', 'Checkout <API>', 'Team Pulse'), service('s2', 'Search', null)],
  components: [comp('c1', 'pkg', 's1'), comp('c2', 'other', 's2')],
  open: [
    f('old', { cveId: 'CVE-1' }), // P2 seen Dec 1, due Dec 8: overdue
    f('new', { priority: 'P1', firstSeen: '2026-12-10T00:00:00Z' }), // due Dec 12
    f('acc', { acceptance: { by: 'u', reason: 'Disabled by <config>', until: '2026-12-20', at: '' } }),
    f('s2', { componentId: 'c2', serviceId: 's2', issueKey: null, priority: 'P4' }),
  ],
  settings: DEFAULT_SETTINGS,
  today: '2026-12-11',
};

describe('weekStart', () => {
  it('returns the Monday of the week, including on Mondays and Sundays', () => {
    expect(weekStart(now)).toBe('2026-12-07');
    expect(weekStart(new Date('2026-12-07T00:00:00Z'))).toBe('2026-12-07');
    expect(weekStart(new Date('2026-12-13T23:00:00Z'))).toBe('2026-12-07');
  });
});

describe('renderDigest', () => {
  const audit = [
    { at: '2026-12-10T09:00:00.000Z', actor: 'acc-1', action: 'risk.accepted', subject: 'GHSA-acc in npm:pkg@1.0.0', detail: 'until 2026-12-20' },
    { at: '2026-12-10T09:00:00.000Z', actor: 'system', action: 'scan.completed', subject: 'scan', detail: '' },
    { at: '2026-11-01T09:00:00.000Z', actor: 'acc-1', action: 'risk.accepted', subject: 'too old', detail: '' },
  ];
  const { title, body } = renderDigest(data, [f('gone', { status: 'resolved', resolvedAt: '2026-12-09T00:00:00Z', cveId: 'CVE-9' })], audit, now);

  it('titles the page by week and summarizes counts', () => {
    expect(title).toBe('Security digest: week of 2026-12-07');
    expect(body).toContain('<strong>3</strong> open advisories across 2 services, 1 with an accepted risk, tracked in 1 Jira issues');
    expect(body).toContain('1 overdue');
  });

  it('lists overdue items with a live Jira macro, and acceptances ending soon', () => {
    expect(body).toMatch(/<h2>Overdue<\/h2><table>.*CVE-1.*ac:name="jira".*SEC-1.*<\/table>/);
    expect(body).toContain('ends within 14 days');
    expect(body).toContain('1 new and 1 resolved advisories');
  });

  it('exports only decisions from the last 7 days, with user mentions', () => {
    expect(body).toContain('ri:account-id="acc-1"');
    expect(body).not.toContain('scan.completed');
    expect(body).not.toContain('too old');
  });

  it('escapes text from services, reasons and advisories', () => {
    expect(body).toContain('Checkout &lt;API&gt;');
    expect(body).toContain('Disabled by &lt;config&gt;');
    expect(body).not.toContain('<API>');
  });
});
