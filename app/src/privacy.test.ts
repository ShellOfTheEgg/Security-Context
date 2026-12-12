import { describe, expect, it } from 'vitest';
import { CLOSED_ACCOUNT, DEFAULT_SETTINGS, Finding, Service } from './model';
import { scrubAudit, storedAccountIds } from './privacy';

const service = (contactAccountId: string | null) => ({ id: 's', name: 'S', jiraProjectKey: 'SEC', teamAri: null, teamName: null, contactAccountId, exposure: 'public', criticality: 'high', revision: 1 }) as Service;
const finding = (by: string | null) => ({ acceptance: by ? { by, reason: 'r', until: '2027-01-01', at: '' } : null }) as Finding;
const entry = (actor: string, contact?: string) => ({ at: '2026-12-12T00:00:00Z', actor, action: 'service.updated', subject: 'S', detail: 'd', ...(contact ? { contact } : {}) });

describe('storedAccountIds', () => {
  it('collects every stored account id once, without system or closed markers', () => {
    const ids = storedAccountIds(
      { ...DEFAULT_SETTINGS, graphAccountId: 'admin' },
      [service('contact'), service(null)],
      [finding('acceptor'), finding(null)],
      [entry('system'), entry('admin', 'contact'), entry(CLOSED_ACCOUNT), entry('auditor')],
    );
    expect(ids.sort()).toEqual(['acceptor', 'admin', 'auditor', 'contact']);
  });
});

describe('scrubAudit', () => {
  const closed = new Set(['gone']);
  it('replaces a closed actor and drops a closed contact, leaving other entries alone', () => {
    expect(scrubAudit(entry('gone', 'kept'), closed)).toEqual({ ...entry(CLOSED_ACCOUNT), contact: 'kept' });
    expect(scrubAudit(entry('admin', 'gone'), closed)).toEqual(entry('admin'));
    expect(scrubAudit(entry('admin', 'kept'), closed)).toBeNull();
  });
});
