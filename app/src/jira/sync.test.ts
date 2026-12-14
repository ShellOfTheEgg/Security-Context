import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, Finding, InventoryComponent, Service } from '../model';
import type { Reconciled } from '../scan/reconcile';

const calls: { method: string; path: string; body: any }[] = [];
let nextKey = 1;
vi.mock('@forge/api', () => ({
  route: (s: TemplateStringsArray, ...v: unknown[]) => s.reduce((acc, part, i) => acc + part + (i < v.length ? String(v[i]) : ''), ''),
  default: {
    asApp: () => ({
      requestJira: async (path: string, opts?: { method?: string; body?: string }) => {
        const method = opts?.method ?? 'GET';
        calls.push({ method, path, body: opts?.body ? JSON.parse(opts.body) : undefined });
        const reply = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
        if (path.includes('/createmeta/')) return reply(200, { issueTypes: [{ id: '10', name: 'Task' }, { id: '11', name: 'Bug' }] });
        if (method === 'POST' && path === '/rest/api/3/issue') return reply(201, { key: `SEC-${nextKey++}` });
        if (method === 'GET' && path.startsWith('/rest/api/3/issue/MANUAL-1?fields=assignee')) return reply(200, { fields: { assignee: { accountId: 'someone-else' } } });
        if (method === 'PUT') return reply(204, {});
        if (method === 'GET' && path.startsWith('/rest/api/3/issue/GONE-1')) return reply(404, {});
        return reply(201, {});
      },
    }),
  },
}));
vi.mock('../store', () => ({ audit: vi.fn(async () => undefined), saveFindings: vi.fn(async () => undefined) }));
vi.mock('../graph', () => ({ teamMembers: vi.fn(async () => []) }));

const { reassignIssues, syncIssues } = await import('./issues');

const f = (id: string, componentId: string, over: Partial<Finding> = {}): Finding => ({
  id,
  componentId,
  serviceId: 's1',
  packageRef: 'npm:x@1.0.0',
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
  reasons: [],
  status: 'open',
  firstSeen: '2026-12-11T00:00:00Z',
  lastSeen: '2026-12-11T00:00:00Z',
  resolvedAt: null,
  issueKey: null,
  acceptance: null,
  slaFrom: null,
  ...over,
});
const empty = (): Reconciled => ({ opened: [], reopened: [], reprioritized: [], unchanged: [], resolved: [] });
const service: Service = { id: 's1', name: 'API', jiraProjectKey: 'SEC', teamAri: null, teamName: null, contactAccountId: null, exposure: 'public', criticality: 'high', revision: 1 };
const comp = (id: string): InventoryComponent => ({ id, name: id, ecosystem: 'npm', version: '1.0.0', serviceId: 's1' });
const components = new Map(['a', 'b', 'c'].map((id) => [id, comp(id)]));
const services = new Map([['s1', service]]);

describe('syncIssues', () => {
  beforeEach(() => {
    calls.length = 0;
    nextKey = 1;
  });

  it('opens one issue per component, as a Bug, and skips components with only record findings', async () => {
    const r = empty();
    r.opened = [f('1', 'a'), f('2', 'a'), f('3', 'b'), f('4', 'c', { action: 'record', priority: 'P4' })];
    const out = await syncIssues(r, components, services, DEFAULT_SETTINGS, 'u');
    const created = calls.filter((c) => c.method === 'POST' && c.path === '/rest/api/3/issue');
    expect(out.created).toBe(2);
    expect(created).toHaveLength(2);
    expect(created[0].body.fields.issuetype).toEqual({ id: '11' });
    expect(r.opened.map((x) => x.issueKey)).toEqual(['SEC-1', 'SEC-1', 'SEC-2', null]);
  });

  it('adds new advisories to the existing issue with one comment and a refreshed summary', async () => {
    const r = empty();
    r.unchanged = [f('1', 'a', { issueKey: 'SEC-7' })];
    r.opened = [f('2', 'a', { priority: 'P1', score: 9 })];
    const out = await syncIssues(r, components, services, DEFAULT_SETTINGS, 'u');
    expect(out.created).toBe(0);
    expect(r.opened[0].issueKey).toBe('SEC-7');
    expect(out.updated).toEqual([r.opened[0]]);
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.path).toBe('/rest/api/3/issue/SEC-7');
    expect(put?.body.fields.summary).toMatch(/^\[P1\] Upgrade a 1.0.0 to 1.0.5/);
    expect(calls.filter((c) => c.path === '/rest/api/3/issue/SEC-7/comment')).toHaveLength(1);
  });

  it('raises a new issue in the same scan when the linked one was deleted', async () => {
    const r = empty();
    r.unchanged = [f('1', 'a', { issueKey: 'GONE-1' })];
    const out = await syncIssues(r, components, services, DEFAULT_SETTINGS, 'u');
    expect(out.created).toBe(1);
    expect(r.unchanged[0].issueKey).toBe('SEC-1');
    expect(calls.some((c) => c.path.startsWith('/rest/api/3/issue/GONE-1/comment'))).toBe(false);
  });

  it('tells the issue when every advisory is resolved, without editing it', async () => {
    const r = empty();
    r.resolved = [f('1', 'a', { status: 'resolved', issueKey: 'SEC-7' })];
    await syncIssues(r, components, services, DEFAULT_SETTINGS, 'u');
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
    const comment = calls.find((c) => c.path.endsWith('/comment'));
    expect(JSON.stringify(comment?.body)).toContain('All advisories for this component are resolved');
  });

  it('caps new issues per scan, most urgent first, and reports the rest as pending', async () => {
    const many = new Map(Array.from({ length: 12 }, (_, i) => [`k${i}`, comp(`k${i}`)]));
    const r = empty();
    r.opened = Array.from({ length: 12 }, (_, i) => f(`${i}`, `k${i}`, i === 11 ? { priority: 'P1', score: 9 } : {}));
    const out = await syncIssues(r, many, services, DEFAULT_SETTINGS, 'u');
    expect(out).toMatchObject({ created: 10, pending: 2 });
    expect(r.opened[11].issueKey).toBe('SEC-1');
  });

  it('does not raise an issue for a component whose only raise-worthy advisory is accepted', async () => {
    const r = empty();
    r.opened = [f('1', 'a', { acceptance: { by: 'u', reason: 'Mitigated by config', until: '2099-01-01', at: '' } })];
    expect((await syncIssues(r, components, services, DEFAULT_SETTINGS, 'u')).created).toBe(0);
  });

  it('reassigns only issues still with the previous contact', async () => {
    const open = [f('1', 'a', { issueKey: 'SEC-7' }), f('2', 'b', { issueKey: 'MANUAL-1' }), f('3', 'c', { issueKey: 'SEC-7' })];
    expect(await reassignIssues('s1', null, 'new-contact', open, 'u')).toBe(1);
    const puts = calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/assignee'));
    expect(puts.map((c) => [c.path, c.body])).toEqual([['/rest/api/3/issue/SEC-7/assignee', { accountId: 'new-contact' }]]);
  });
});

