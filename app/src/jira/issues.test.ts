import { describe, expect, it } from 'vitest';
import { DEFAULT_SLA, Finding, InventoryComponent, Service } from '../model';
import { dueDate, issueFields, issueHeadline, teamLabel } from './issues';

const finding = (over: Partial<Finding>): Finding => ({
  id: 'f1',
  componentId: 'c1',
  serviceId: 's1',
  packageRef: 'Maven:org.apache.logging.log4j:log4j-core@2.14.1',
  advisoryId: 'GHSA-jfh8-c2jp-5v3q',
  cveId: 'CVE-2021-44228',
  summary: 'Remote code injection in Log4j',
  cvss: 10,
  cvssSource: 'vector',
  epss: 0.944,
  kev: true,
  fixedVersion: '2.15.0',
  priority: 'P1',
  score: 10,
  action: 'raise',
  reasons: ['Listed in CISA KEV'],
  status: 'open',
  firstSeen: '2026-12-11T08:00:00.000Z',
  lastSeen: '2026-12-11T08:00:00.000Z',
  resolvedAt: null,
  issueKey: null,
  acceptance: null,
  slaFrom: null,
  ...over,
});
const log4shell = finding({});
const dos = finding({ id: 'f2', advisoryId: 'GHSA-7rjr-3q55-vv33', cveId: 'CVE-2021-45046', priority: 'P2', score: 7, kev: false, epss: null, fixedVersion: '2.16.0', firstSeen: '2026-12-01T08:00:00.000Z' });
const component: InventoryComponent = { id: 'c1', name: 'org.apache.logging.log4j:log4j-core', ecosystem: 'Maven', version: '2.14.1', serviceId: 's1' };
const service: Service = {
  id: 's1',
  name: 'Checkout API',
  jiraProjectKey: 'SECOPS',
  teamAri: 'ari:cloud:identity::team/t1',
  teamName: 'Team Pulse',
  contactAccountId: null,
  exposure: 'public',
  criticality: 'high',
  revision: 1,
};
const members = [{ accountId: 'a1', name: 'Ana Ruiz' }];
const json = (v: unknown) => JSON.stringify(v);

describe('issueHeadline', () => {
  it('names the upgrade that fixes every advisory and the highest priority', () => {
    const h = issueHeadline(component, service, [dos, log4shell], DEFAULT_SLA);
    expect(h.summary).toBe('[P1] Upgrade org.apache.logging.log4j:log4j-core 2.14.1 to 2.16.0 in Checkout API (2 advisories)');
  });

  it('is due when the earliest advisory is due under its own SLA', () => {
    // P1 seen Dec 11 + 2 days = Dec 13; P2 seen Dec 1 + 7 days = Dec 8
    expect(issueHeadline(component, service, [log4shell, dos], DEFAULT_SLA).duedate).toBe('2026-12-08');
  });

  it('says when no fix is published', () => {
    const h = issueHeadline(component, service, [finding({ fixedVersion: null })], DEFAULT_SLA);
    expect(h.summary).toBe('[P1] org.apache.logging.log4j:log4j-core 2.14.1 in Checkout API: 1 advisory, no fix published');
  });
});

describe('issueFields', () => {
  it('lists every advisory with a link, labels, and leaves it unassigned with team members when there is no contact', () => {
    const f = issueFields(component, service, [log4shell, dos], '10004', DEFAULT_SLA, members);
    const d = json(f.description);
    expect(f.project).toEqual({ key: 'SECOPS' });
    expect(f.issuetype).toEqual({ id: '10004' });
    expect(f.labels).toEqual(['security-context', 'priority-p1', 'team-team-pulse']);
    expect(f).not.toHaveProperty('assignee');
    expect(d).toContain('https://osv.dev/vulnerability/GHSA-jfh8-c2jp-5v3q');
    expect(d).toContain('CISA known exploited');
    expect(d).toContain('same major version');
    expect(d).toContain('Ana Ruiz');
  });

  it('assigns the primary contact and flags major upgrades and unfixed advisories', () => {
    const f = issueFields(component, { ...service, contactAccountId: 'acc-9' }, [log4shell, finding({ id: 'f3', advisoryId: 'X', fixedVersion: '3.0.0' }), finding({ id: 'f4', advisoryId: 'Y', fixedVersion: null })], '1', DEFAULT_SLA, members);
    const d = json(f.description);
    expect(f).toHaveProperty('assignee', { accountId: 'acc-9' });
    expect(d).not.toContain('Ana Ruiz');
    expect(d).toContain('crosses a major version');
    expect(d).toContain('1 advisory below has no published fix');
  });

  it('lists at most 25 advisories, and says when the decision search was unavailable', () => {
    const many = Array.from({ length: 30 }, (_, i) => finding({ id: `m${i}`, advisoryId: `GHSA-m${i}`, cveId: null, kev: false }));
    const record = { at: '', terms: { advisories: [], packageTerm: null }, candidates: [], judgement: null, unavailable: ['Confluence'] };
    const d = json(issueFields(component, service, many, '1', DEFAULT_SLA, null, record).description);
    expect(d).toContain('GHSA-m24');
    expect(d).not.toContain('GHSA-m25"');
    expect(d).toContain('+5 more advisories');
    expect(d).toContain('Confluence search unavailable');
    expect(d).not.toContain('no Confluence page or Jira issue mentions');
  });
});

describe('helpers', () => {
  it('computes due dates across month ends and makes label-safe team names', () => {
    expect(dueDate('2026-12-30T10:00:00Z', 2)).toBe('2027-01-01');
    expect(teamLabel('  Platform & Payments!  ')).toBe('team-platform-payments');
  });
});

describe('issueHeadline with risk acceptances', () => {
  const accepted = (f: Finding, until: string) => ({ ...f, acceptance: { by: 'u', reason: 'Mitigated by config', until, at: '' } });

  it('ignores accepted advisories for priority and due date', () => {
    const h = issueHeadline(component, service, [accepted(log4shell, '2027-01-31'), dos], DEFAULT_SLA, '2026-12-11');
    expect(h.summary.startsWith('[P2] Upgrade')).toBe(true);
    expect(h.duedate).toBe('2026-12-08');
  });

  it('is due when the first acceptance ends once everything is accepted', () => {
    const h = issueHeadline(component, service, [accepted(log4shell, '2027-01-31'), accepted(dos, '2027-01-15')], DEFAULT_SLA, '2026-12-11');
    expect(h.summary.startsWith('[P1, risk accepted until 2027-01-15] Upgrade')).toBe(true);
    expect(h.duedate).toBe('2027-01-15');
  });

  it('restarts the SLA clock after an acceptance ended', () => {
    expect(issueHeadline(component, service, [{ ...dos, slaFrom: '2027-01-16T00:00:00.000Z' }], DEFAULT_SLA, '2027-01-16').duedate).toBe('2027-01-23');
  });
});
