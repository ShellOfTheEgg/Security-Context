// Risk acceptance (F1): shared by the admin page (Jira admins) and the Rovo action (owning team or Jira admins).
import api, { route } from '@forge/api';
import { teamMembers } from './graph';
import { refreshIssue } from './jira/issues';
import { Acceptance, ConflictError, Finding, Service, ValidationError } from './model';
import * as store from './store';

/** Jira admin check as the calling user (their own permissions, not the app's). */
export async function isJiraAdmin(): Promise<boolean> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  const body = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  return res.ok && Boolean(body.permissions?.ADMINISTER?.havePermission);
}

/** Members of the owning team (as the user sees it in Teamwork Graph) and Jira admins may accept a service's risks. */
export async function canAccept(accountId: string, service: Service): Promise<boolean> {
  if (service.teamAri) {
    const members = await teamMembers(service.teamAri).catch(() => null);
    if (members?.some((m) => m.accountId === accountId)) return true;
  }
  return isJiraAdmin();
}

const label = (f: Finding) => `${f.cveId ?? f.advisoryId} in ${f.packageRef}`;

// Holds the scan lock, so a running scan cannot save an older copy of these findings over the change.
async function withLock<T>(actor: string, fn: () => Promise<T>): Promise<T> {
  if (!(await store.acquireScanLock(actor))) throw new ConflictError('A scan is running right now. Try again in a minute.');
  try {
    return await fn();
  } finally {
    await store.releaseScanLock();
  }
}

async function change(ids: string[], actor: string, apply: (f: Finding) => void, line: (f: Finding) => string, action: string, detail: (f: Finding) => string) {
  return withLock(actor, async () => {
    const [open, components, services, settings] = await Promise.all([store.findingsByStatus('open'), store.listComponents(), store.listServices(), store.getSettings()]);
    const wanted = new Set(ids);
    const targets = open.filter((f) => wanted.has(f.id));
    if (!targets.length) throw new ValidationError('None of those findings is open any more. Reload and try again.');
    targets.forEach(apply);
    await store.saveFindings(targets);
    for (const f of targets) await store.audit({ actor, action, subject: label(f), detail: detail(f) });

    // One comment per affected issue, with its summary and due date refreshed.
    const byIssue = new Map<string, Finding[]>();
    for (const f of targets) if (f.issueKey) byIssue.set(f.issueKey, [...(byIssue.get(f.issueKey) ?? []), f]);
    const componentMap = new Map(components.map((c) => [c.id, c]));
    const serviceMap = new Map(services.map((s) => [s.id, s]));
    for (const [key, changed] of byIssue) {
      try {
        await refreshIssue(key, open.filter((f) => f.issueKey === key), changed.map(line), componentMap, serviceMap, settings);
      } catch (e) {
        await store.audit({ actor, action: 'issue.update_failed', subject: key, detail: String((e as Error).message ?? e) });
      }
    }
    return { changed: targets.length, issues: [...byIssue.keys()] };
  });
}

export function acceptRisk(ids: string[], input: Pick<Acceptance, 'reason' | 'until'>, by: string) {
  const at = new Date().toISOString();
  return change(
    ids,
    by,
    (f) => (f.acceptance = { by, reason: input.reason, until: input.until, at }),
    (f) => `Risk accepted for ${f.cveId ?? f.advisoryId} until ${input.until}: ${input.reason}`,
    'risk.accepted',
    () => `until ${input.until}: ${input.reason}`,
  );
}

export function revokeRisk(ids: string[], by: string) {
  return change(
    ids,
    by,
    (f) => (f.acceptance = null),
    (f) => `Risk acceptance for ${f.cveId ?? f.advisoryId} revoked; it counts toward priority and due date again`,
    'risk.revoked',
    () => 'Acceptance revoked',
  );
}
