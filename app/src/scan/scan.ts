// The scan: inventory -> advisories (OSV) -> exploit signals (EPSS, KEV) -> deterministic triage -> findings + audit.
import { fetchEpss, fetchKevCves } from '../advisories/exploit';
import { componentKey, fetchAdvisories } from '../advisories/osv';
import { syncIssues } from '../jira/issues';
import { Finding, findingId } from '../model';
import { removeClosedAccounts } from '../privacy';
import * as store from '../store';
import { triage } from '../triage/triage';
import { Observation, reconcile } from './reconcile';

/** Ends acceptances whose last day is before today; their SLA clock restarts the day after. Mutates and returns them. */
export function expireAcceptances(open: Finding[], today: string): Finding[] {
  const expired = open.filter((f) => f.acceptance && f.acceptance.until < today);
  for (const f of expired) {
    f.slaFrom = new Date(Date.parse(f.acceptance!.until) + 86_400_000).toISOString();
    f.acceptance = null;
  }
  return expired;
}

export interface ScanSummary {
  components: number;
  advisories: number;
  opened: number;
  reopened: number;
  reprioritized: number;
  resolved: number;
  open: number;
  issuesCreated: number;
  issuesPending: number;
  issuesFailed: number;
}

export async function runScan(actor: string): Promise<ScanSummary> {
  const [components, services] = await Promise.all([store.listComponents(), store.listServices()]);
  const serviceById = new Map(services.map((s) => [s.id, s]));

  const advisories = components.length ? await fetchAdvisories(components) : new Map();
  const cves = [...advisories.values()].flat().flatMap((a) => (a.cveId ? [a.cveId] : []));
  const existing = [...(await store.findingsByStatus('open')), ...(await store.findingsByStatus('resolved'))];
  // EPSS and KEV only adjust priority: if one is down, keep the values from the last scan instead of failing.
  const degraded: string[] = [];
  const previous = <T>(source: string, value: T) => (e: unknown) => (console.error(`${source} unavailable`, e), degraded.push(`${source} unavailable, previous values kept`), value);
  const [epss, kev] = cves.length
    ? await Promise.all([
        fetchEpss(cves).catch(previous('EPSS', new Map(existing.flatMap((f) => (f.cveId && f.epss !== null ? [[f.cveId, f.epss] as const] : []))))),
        fetchKevCves().catch(previous('CISA KEV', new Set(existing.flatMap((f) => (f.cveId && f.kev ? [f.cveId] : []))))),
      ])
    : [new Map<string, number>(), new Set<string>()];

  const observed: Observation[] = [];
  for (const c of components) {
    const service = serviceById.get(c.serviceId);
    console.log(`Scan ${componentKey(c)}: ${advisories.get(componentKey(c))?.length ?? 0} advisories${service ? '' : ', skipped: service not found'}`);
    if (!service) continue; // orphaned component; the admin page prevents this
    for (const a of advisories.get(componentKey(c)) ?? []) {
      const e = a.cveId ? epss.get(a.cveId) ?? null : null;
      const k = a.cveId ? kev.has(a.cveId) : false;
      const t = triage({ cvss: a.cvss, epss: e, kev: k, exposure: service.exposure, criticality: service.criticality });
      const reasons = a.cvssSource === 'label' ? [`CVSS estimated from the advisory's severity label`, ...t.reasons] : t.reasons;
      observed.push({
        id: findingId(c.id, a.id),
        componentId: c.id,
        serviceId: service.id,
        packageRef: `${c.ecosystem}:${c.name}@${c.version}`,
        advisoryId: a.id,
        cveId: a.cveId,
        summary: a.summary,
        cvss: a.cvss,
        cvssSource: a.cvssSource,
        epss: e,
        kev: k,
        fixedVersion: a.fixedVersion,
        priority: t.priority,
        score: t.score,
        action: t.action,
        reasons,
      });
    }
  }

  const r = reconcile(existing, observed, new Date().toISOString());
  const expired = expireAcceptances([...r.opened, ...r.reopened, ...r.reprioritized.map((x) => x.after), ...r.unchanged], new Date().toISOString().slice(0, 10));
  await store.saveFindings([...r.opened, ...r.reopened, ...r.reprioritized.map((x) => x.after), ...r.unchanged, ...r.resolved]);

  const label = (f: { advisoryId: string; cveId: string | null; packageRef: string }) => `${f.cveId ?? f.advisoryId} in ${f.packageRef}`;
  const serviceName = (id: string) => serviceById.get(id)?.name ?? 'removed service';
  for (const f of [...r.opened, ...r.reopened]) {
    await store.audit({
      actor,
      action: r.reopened.includes(f) ? 'finding.reopened' : 'finding.opened',
      subject: label(f),
      detail: `${f.priority} for ${serviceName(f.serviceId)} (${f.action === 'raise' ? 'raise issue' : 'record only'}): ${f.reasons.join('; ')}`,
    });
  }
  for (const { before, after } of r.reprioritized) {
    await store.audit({ actor, action: 'finding.reprioritized', subject: label(after), detail: `${before.priority} -> ${after.priority}: ${after.reasons.join('; ')}` });
  }
  for (const f of r.resolved) {
    await store.audit({ actor, action: 'finding.resolved', subject: label(f), detail: 'No longer reported for the installed version' });
  }

  for (const f of expired) {
    await store.audit({ actor, action: 'acceptance.expired', subject: label(f), detail: `The risk acceptance ended; the ${f.priority} SLA clock restarted on ${f.slaFrom?.slice(0, 10)}` });
  }
  const issues = await syncIssues(r, new Map(components.map((c) => [c.id, c])), serviceById, await store.getSettings(), actor, expired);
  await store.saveFindings(issues.updated);

  const summary: ScanSummary = {
    components: components.length,
    advisories: observed.length,
    opened: r.opened.length,
    reopened: r.reopened.length,
    reprioritized: r.reprioritized.length,
    resolved: r.resolved.length,
    open: observed.length,
    issuesCreated: issues.created,
    issuesPending: issues.pending,
    issuesFailed: issues.failed,
  };
  await store.audit({
    actor,
    action: 'scan.completed',
    subject: `${summary.components} component(s), ${summary.open} open finding(s)`,
    detail: `opened ${summary.opened}, reopened ${summary.reopened}, reprioritized ${summary.reprioritized}, resolved ${summary.resolved}; issues created ${summary.issuesCreated}, failed ${summary.issuesFailed}, waiting for the next scan ${summary.issuesPending}${degraded.length ? `; ${degraded.join('; ')}` : ''}`,
  });
  return summary;
}

async function lockedScan(actor: string, label: string, privacyCheck = false): Promise<void> {
  const acquired = await store.acquireScanLock(actor).catch(async (e) => {
    await store.audit({ actor, action: 'scan.failed', subject: label, detail: `Could not take the scan lock: ${String(e)}` }).catch(() => undefined);
    throw e;
  });
  if (!acquired) {
    await store.audit({ actor, action: 'scan.skipped', subject: label, detail: 'Another scan is still running; this one was not started' });
    return;
  }
  try {
    const summary = await runScan(actor);
    console.log(`${label} completed`, JSON.stringify(summary));
  } catch (e) {
    console.error(`${label} failed`, e);
    await store.audit({ actor, action: 'scan.failed', subject: label, detail: String(e) }).catch(() => undefined);
    throw e;
  } finally {
    // Runs even when the scan failed (e.g. OSV down); a failed check runs again tomorrow.
    if (privacyCheck) await removeClosedAccounts().catch((e) => console.error('Closed-account check failed', e));
    await store.releaseScanLock();
  }
}

/** Scheduled trigger entry point. */
export const scheduledScan = () => lockedScan('system', 'Daily scan', true);

/** Queue consumer for "Run scan now": runs with the 15-minute limit instead of the 25 seconds a UI call gets. */
export const queuedScan = (event: { body?: { actor?: string } }) => lockedScan(event.body?.actor ?? 'system', 'Manual scan');
