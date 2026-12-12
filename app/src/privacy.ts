// Personal data reporting: Atlassian requires apps that keep account IDs to ask, at least weekly, which of those
// accounts were closed, and to remove them. Runs after the daily scan, while it still holds the scan lock.
import { privacy } from '@forge/api';
import { AuditRecord, CLOSED_ACCOUNT, Finding, Service, Settings } from './model';
import * as store from './store';

/** Pure: every account ID the app stores. */
export function storedAccountIds(settings: Settings, services: Service[], findings: Finding[], audit: AuditRecord[]): string[] {
  const ids = [
    settings.graphAccountId,
    ...services.map((s) => s.contactAccountId),
    ...findings.map((f) => f.acceptance?.by),
    ...audit.flatMap((a) => [a.actor, a.contact]),
  ];
  return [...new Set(ids.filter((id): id is string => Boolean(id) && id !== 'system' && id !== CLOSED_ACCOUNT))];
}

/** Pure: the audit entry without the closed accounts, or null when it does not mention them. */
export function scrubAudit(a: AuditRecord, closed: Set<string>): AuditRecord | null {
  if (!closed.has(a.actor) && !(a.contact && closed.has(a.contact))) return null;
  const { contact, ...rest } = a;
  return { ...rest, actor: closed.has(a.actor) ? CLOSED_ACCOUNT : a.actor, ...(contact && !closed.has(contact) ? { contact } : {}) };
}

/** Reports stored account IDs to Atlassian and removes the closed ones. Returns how many were closed. */
export async function removeClosedAccounts(): Promise<number> {
  const [settings, services, open, resolved, audit] = await Promise.all([
    store.getSettings(),
    store.listServices(),
    store.findingsByStatus('open'),
    store.findingsByStatus('resolved'),
    store.allAudit(),
  ]);
  const findings = [...open, ...resolved];
  const ids = storedAccountIds(settings, services, findings, audit.map((a) => a.value));
  const now = new Date().toISOString();
  // updatedAt = now: the app keeps no profile data (names, emails) to refresh, so only "closed" matters.
  const updates = await privacy.reportPersonalData(ids.map((accountId) => ({ accountId, updatedAt: now })));
  const closed = new Set(updates.filter((u) => u.status === 'closed').map((u) => u.accountId));
  console.log(`Closed-account check: ${ids.length} account(s) reported, ${closed.size} closed`);
  if (!closed.size) return 0;

  if (settings.graphAccountId && closed.has(settings.graphAccountId)) await store.saveSettings({ ...settings, graphAccountId: null });
  const contacts = services.filter((s) => s.contactAccountId && closed.has(s.contactAccountId));
  for (const s of contacts) await store.updateService({ ...s, contactAccountId: null, revision: s.revision + 1 }, s.revision);
  const accepted = findings.filter((f) => f.acceptance && closed.has(f.acceptance.by));
  accepted.forEach((f) => (f.acceptance = { ...f.acceptance!, by: CLOSED_ACCOUNT }));
  await store.saveFindings(accepted);
  let entries = 0;
  for (const { key, value } of audit) {
    const scrubbed = scrubAudit(value, closed);
    if (scrubbed) {
      await store.replaceAudit(key, scrubbed);
      entries++;
    }
  }
  await store.audit({
    actor: 'system',
    action: 'privacy.accounts_closed',
    subject: `${closed.size} closed Atlassian account(s)`,
    detail: `Removed from ${contacts.length} service contact(s), ${accepted.length} risk acceptance(s), ${entries} audit entr${entries === 1 ? 'y' : 'ies'}${settings.graphAccountId && closed.has(settings.graphAccountId) ? ' and the Teamwork Graph identity in Settings' : ''}`,
  });
  return closed.size;
}
