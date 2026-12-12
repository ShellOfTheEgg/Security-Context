import { describe, expect, it } from 'vitest';
import type { Finding } from '../model';
import { Observation, reconcile } from './reconcile';

const obs = (id: string, priority: Finding['priority'] = 'P2'): Observation => ({
  id,
  componentId: 'c1',
  serviceId: 's1',
  packageRef: 'npm:lodash@4.17.15',
  advisoryId: `GHSA-${id}`,
  cveId: null,
  summary: 'x',
  cvss: 7.4,
  cvssSource: 'vector',
  epss: null,
  kev: false,
  fixedVersion: '4.17.19',
  priority,
  score: 6.7,
  action: 'raise',
  reasons: [],
});

const stored = (id: string, status: Finding['status'], priority: Finding['priority'] = 'P2'): Finding => ({
  ...obs(id, priority),
  status,
  firstSeen: 'T0',
  lastSeen: 'T0',
  resolvedAt: status === 'resolved' ? 'T0' : null,
  issueKey: 'SEC-1',
  acceptance: null,
  slaFrom: null,
});

describe('reconcile', () => {
  it('opens new findings with first and last seen set to now', () => {
    const r = reconcile([], [obs('a')], 'T1');
    expect(r.opened).toHaveLength(1);
    expect(r.opened[0]).toMatchObject({ status: 'open', firstSeen: 'T1', lastSeen: 'T1', issueKey: null });
  });

  it('keeps first seen and the issue key for findings still present', () => {
    const r = reconcile([stored('a', 'open')], [obs('a')], 'T1');
    expect(r.unchanged[0]).toMatchObject({ firstSeen: 'T0', lastSeen: 'T1', issueKey: 'SEC-1' });
  });

  it('reports priority changes with before and after', () => {
    const r = reconcile([stored('a', 'open', 'P3')], [obs('a', 'P1')], 'T1');
    expect(r.reprioritized).toHaveLength(1);
    expect(r.reprioritized[0].before.priority).toBe('P3');
    expect(r.reprioritized[0].after.priority).toBe('P1');
  });

  it('resolves open findings that were not observed, and ignores already resolved ones', () => {
    const r = reconcile([stored('a', 'open'), stored('b', 'resolved')], [], 'T1');
    expect(r.resolved).toHaveLength(1);
    expect(r.resolved[0]).toMatchObject({ id: 'a', status: 'resolved', resolvedAt: 'T1' });
  });

  it('reopens a resolved finding that appears again', () => {
    const r = reconcile([stored('a', 'resolved')], [obs('a')], 'T1');
    expect(r.reopened[0]).toMatchObject({ status: 'open', resolvedAt: null, firstSeen: 'T0' });
  });
});
