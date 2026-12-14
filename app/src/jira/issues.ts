// Jira issues: one per component that needs an upgrade (not one per advisory), kept current by the scan.
import api, { route } from '@forge/api';
import { findCandidates, searchTerms } from '../context/decisions';
import type { Decision } from '../context/judge';
import { DecisionRecord, priorDecisions } from '../context/prior';
import { Member, teamMembers } from '../graph';
import { effectiveSla, Finding, InventoryComponent, isAccepted, PRIORITIES, Service, Settings, Sla } from '../model';
import type { Reconciled } from '../scan/reconcile';
import { upgradePlan } from '../scan/upgrade';
import * as store from '../store';

// shortcut: caps new issues per scan so a large inventory cannot flood a project or the 25s manual-scan limit; the rest are raised on later scans.
const MAX_LISTED = 25; // keeps the description under Jira's 32,767-character limit
export const MAX_ISSUES_PER_SCAN = 10;

// ---- Atlassian Document Format helpers ----
type Adf = Record<string, unknown>;
const txt = (text: string, href?: string | null): Adf => ({ type: 'text', text, ...(href ? { marks: [{ type: 'link', attrs: { href } }] } : {}) });
const para = (...content: Adf[]): Adf => ({ type: 'paragraph', content });
const list = (items: Adf[][]): Adf => ({ type: 'bulletList', content: items.map((i) => ({ type: 'listItem', content: [para(...i)] })) });
const bullets = (items: string[]) => list(items.map((i) => [txt(i)]));
const doc = (...content: Adf[]): Adf => ({ type: 'doc', version: 1, content });

export const dueDate = (from: string, days: number) => new Date(Date.parse(from) + days * 86_400_000).toISOString().slice(0, 10);
export const teamLabel = (teamName: string) => `team-${teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
export const advisoryUrl = (advisoryId: string) => `https://osv.dev/vulnerability/${encodeURIComponent(advisoryId)}`;
const advisories = (n: number) => (n === 1 ? '1 advisory' : `${n} advisories`);
const today = () => new Date().toISOString().slice(0, 10);
/** The SLA clock starts when the advisory was first seen, or when a risk acceptance on it ended. */
export const slaStart = (f: Pick<Finding, 'firstSeen' | 'slaFrom'>) => f.slaFrom ?? f.firstSeen;
const byUrgency = (a: Finding, b: Finding) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || b.score - a.score;

/**
 * Summary and due date: recomputed whenever the component's open advisories change.
 * Accepted advisories do not set the priority or due date; if all are accepted, the issue is due when the first acceptance ends.
 */
export function issueHeadline(component: InventoryComponent, service: Service, findings: Finding[], sla: Sla, now = today()) {
  const sorted = [...findings].sort(byUrgency);
  const active = sorted.filter((f) => !isAccepted(f, now));
  const top = (active.length ? active : sorted)[0];
  const plan = upgradePlan(component.version, sorted.map((f) => f.fixedVersion));
  const n = advisories(sorted.length);
  const firstExpiry = sorted.flatMap((f) => (f.acceptance ? [f.acceptance.until] : [])).sort()[0];
  const tag = active.length ? `[${top.priority}]` : `[${top.priority}, risk accepted until ${firstExpiry}]`;
  const summary = plan.target
    ? `${tag} Upgrade ${component.name} ${component.version} to ${plan.target} in ${service.name} (${n})`
    : `${tag} ${component.name} ${component.version} in ${service.name}: ${n}, no fix published`;
  // Each advisory has its own SLA clock; the issue is due when the earliest one is.
  const raise = active.filter((f) => f.action === 'raise');
  const due = active.length ? (raise.length ? raise : active).map((f) => dueDate(slaStart(f), sla[f.priority])).sort()[0] : firstExpiry;
  return { summary: summary.slice(0, 255), duedate: due, top, sorted, plan };
}

export const DECISION_LABEL: Record<Decision, string> = {
  accepted: 'risk accepted',
  mitigated: 'mitigated',
  fixed: 'fixed',
  not_affected: 'not affected',
  unrelated: 'unrelated',
  other: 'other decision',
};
export const ACTION_LABEL = {
  fix: 'fix as raised',
  follow_prior_decision: 'follow the prior decision, after confirming it still holds',
  review: 'review the records below before acting',
};
// Only P1-P3 get the search and AI step; P4 findings are recorded without it.
export const needsContext = (findings: Finding[]) => findings.some((f) => f.priority !== 'P4' && !isAccepted(f, today()));

/** The "Prior decisions" part of an issue description. Nothing when the search did not run. */
export function decisionsSection(d: DecisionRecord | null): Adf[] {
  if (!d) return [];
  const n = d.candidates.length;
  const gap = d.unavailable?.length ? [para(txt(`(${d.unavailable.join(' and ')} search unavailable during this scan; check there manually.)`))] : [];
  if (!n) return gap.length ? gap : [para(txt('Prior decisions: no Confluence page or Jira issue mentions these advisories or this package.'))];
  if (!d.judgement) {
    return [
      para(txt(`Prior decisions: ${n} record${n === 1 ? '' : 's'} mention these advisories (automatic review unavailable). Check them before fixing:`)),
      list(d.candidates.map((c) => [txt(c.title, c.url)])),
      ...gap,
    ];
  }
  const judged = new Map(d.judgement.candidates.map((j) => [j.ref, j]));
  const relevant = d.candidates.filter((c) => judged.get(c.ref)?.relevant);
  return [
    para(txt(`Prior decisions (AI-assisted review of ${n} record${n === 1 ? '' : 's'} in Confluence and Jira; verify the linked sources):`)),
    relevant.length
      ? list(relevant.map((c) => [txt(`[${DECISION_LABEL[judged.get(c.ref)!.decision]}] `), txt(c.title, c.url), txt(`: ${judged.get(c.ref)!.summary}`)]))
      : para(txt('None of them records a decision about this exposure.')),
    para(txt(`Recommendation: ${ACTION_LABEL[d.judgement.recommendation.action]}. ${d.judgement.recommendation.reason}`)),
    ...gap,
  ];
}

/** Fields for a new issue. members is listed only when nobody is assigned. */
export function issueFields(
  component: InventoryComponent,
  service: Service,
  findings: Finding[],
  issueTypeId: string,
  sla: Sla,
  members: Member[] | null,
  decisions: DecisionRecord | null = null,
) {
  const { summary, duedate, top, sorted, plan } = issueHeadline(component, service, findings, sla);
  const unfixedNote = plan.unfixed ? ` ${advisories(plan.unfixed)} below ${plan.unfixed === 1 ? 'has' : 'have'} no published fix yet: consider replacing the package or mitigating until one is released.` : '';
  const action =
    plan.kind === 'none'
      ? 'No fixed version is published for these advisories yet. Consider replacing the package, or mitigating until a fix is released.'
      : `Upgrade ${component.name} from ${component.version} to ${plan.target}. ${
          plan.kind === 'major' ? 'This crosses a major version: review the release notes for breaking changes before deploying.' : 'This stays within the same major version, so no breaking changes are expected.'
        }${unfixedNote}`;

  const rows = sorted.slice(0, MAX_LISTED).map((f) => {
    const signals = [
      f.cvss === null ? 'CVSS not published' : `CVSS ${f.cvss.toFixed(1)}${f.cvssSource === 'label' ? ' (estimated)' : ''}`,
      ...(f.epss === null ? [] : [`EPSS ${(f.epss * 100).toFixed(1)}%`]),
      ...(f.kev ? ['CISA known exploited'] : []),
    ];
    const accepted = f.acceptance ? ` Risk accepted until ${f.acceptance.until}: ${f.acceptance.reason}` : '';
    return [
      txt(`[${f.priority}] `),
      txt(f.cveId ?? f.advisoryId, advisoryUrl(f.advisoryId)),
      txt(`: ${f.summary} (${signals.join(', ')}). ${f.fixedVersion ? `Fixed in ${f.fixedVersion}.` : 'No fix published.'}${accepted}`),
    ];
  });

  const owner: Adf[] = [];
  if (service.teamName) owner.push(para(txt(`Owning team: ${service.teamName}.${service.contactAccountId ? '' : ' No primary contact is set, so this issue is unassigned.'}`)));
  if (!service.contactAccountId && members?.length) owner.push(para(txt('Team members:')), bullets(members.map((m) => m.name)));

  return {
    project: { key: service.jiraProjectKey },
    issuetype: { id: issueTypeId },
    summary,
    description: doc(
      para(txt(action)),
      bullets([
        `Package: ${component.ecosystem}:${component.name}@${component.version}`,
        `Service: ${service.name} (${service.exposure} exposure, ${service.criticality} criticality)`,
        `Highest priority: ${top.priority}, due ${duedate} under the team's SLA`,
      ]),
      ...decisionsSection(decisions),
      para(txt('Advisories:')),
      list(rows),
      ...(sorted.length > MAX_LISTED ? [para(txt(`+${sorted.length - MAX_LISTED} more advisories, listed in the Security Context admin page.`))] : []),
      para(txt(`Why ${top.priority}:`)),
      bullets(top.reasons.length ? top.reasons : ['Default weighting']),
      ...owner,
      para(txt('Raised by Security Context. The daily scan comments here when advisories are added, change priority or stop applying.')),
    ),
    duedate,
    labels: ['security-context', `priority-${top.priority.toLowerCase()}`, ...(service.teamName ? [teamLabel(service.teamName)] : [])],
    ...(service.contactAccountId ? { assignee: { accountId: service.contactAccountId } } : {}),
  };
}

// ---- Jira REST (as the app) ----

const issueTypeCache = new Map<string, string>();
async function issueTypeId(projectKey: string): Promise<string> {
  const cached = issueTypeCache.get(projectKey);
  if (cached) return cached;
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  if (!res.ok) throw new Error(`Cannot read issue types of ${projectKey}: HTTP ${res.status}`);
  const body = (await res.json()) as { issueTypes?: { id: string; name: string; subtask?: boolean }[]; values?: { id: string; name: string; subtask?: boolean }[] };
  const types = (body.issueTypes ?? body.values ?? []).filter((t) => !t.subtask);
  const pick = types.find((t) => t.name === 'Bug') ?? types.find((t) => t.name === 'Task') ?? types[0];
  if (!pick) throw new Error(`Project ${projectKey} has no issue type the app can create`);
  issueTypeCache.set(projectKey, pick.id);
  return pick.id;
}

// Fields a project may not allow (not on its screen, or an unassignable contact): dropped and retried once rather than failing.
const OPTIONAL_FIELDS = ['assignee', 'duedate', 'labels'];

async function writeIssue(method: 'POST' | 'PUT', path: ReturnType<typeof route>, fields: Record<string, unknown>): Promise<string | undefined> {
  for (let attempt = 0; ; attempt++) {
    const res = await api.asApp().requestJira(path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ fields }),
    });
    const body = (res.status === 204 ? {} : await res.json().catch(() => ({}))) as { key?: string; errors?: Record<string, string>; errorMessages?: string[] };
    if (res.ok) return body.key;
    const rejected = Object.keys(body.errors ?? {}).filter((k) => OPTIONAL_FIELDS.includes(k));
    if (res.status === 400 && attempt === 0 && rejected.length) {
      fields = Object.fromEntries(Object.entries(fields).filter(([k]) => !rejected.includes(k)));
      continue;
    }
    throw new Error(`Jira rejected the change: HTTP ${res.status} ${JSON.stringify(body.errors ?? body.errorMessages ?? {})}`);
  }
}

/** False only when Jira says the issue is gone; any other error counts as present, so nothing is raised twice. */
async function issueExists(key: string): Promise<boolean> {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=status`);
  return res.status !== 404;
}

async function comment(issueKey: string, lines: string[]): Promise<void> {
  const body = doc(para(txt('Security Context scan update:')), bullets(lines));
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ body }),
  });
  if (!res.ok) throw new Error(`Comment on ${issueKey} failed: HTTP ${res.status}`);
}

// ---- keeping an issue current ----

/** Refreshes summary and due date from the issue's open findings, then posts one comment. Throws on Jira errors. */
export async function refreshIssue(key: string, open: Finding[], lines: string[], components: Map<string, InventoryComponent>, services: Map<string, Service>, settings: Settings) {
  const component = open.length ? components.get(open[0].componentId) : undefined;
  const service = open.length ? services.get(open[0].serviceId) : undefined;
  if (component && service) {
    // shortcut: overwrites a due date someone changed by hand, but only when the advisories change; add an opt-out if teams object.
    const { summary, duedate } = issueHeadline(component, service, open, effectiveSla(settings, service.teamAri));
    await writeIssue('PUT', route`/rest/api/3/issue/${key}`, { summary, duedate });
    lines.push(`Now: ${summary}, due ${duedate}.`);
  }
  await comment(key, lines);
}

/** When a service's primary contact changes, its open issues still assigned to the previous contact (or unassigned, if there was none) follow. */
export async function reassignIssues(serviceId: string, from: string | null, to: string | null, open: Finding[], actor: string): Promise<number> {
  const keys = [...new Set(open.filter((f) => f.serviceId === serviceId && f.issueKey).map((f) => f.issueKey!))];
  let moved = 0;
  for (const key of keys) {
    try {
      const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}?fields=assignee`);
      if (!res.ok) continue;
      const current = ((await res.json()) as { fields?: { assignee?: { accountId?: string } | null } }).fields?.assignee?.accountId ?? null;
      if (current !== from) continue; // someone reassigned it by hand; leave it
      const put = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/assignee`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: to }),
      });
      if (!put.ok) throw new Error(`HTTP ${put.status}`);
      moved++;
      await store.audit({ actor, action: 'issue.reassigned', subject: key, detail: to ? 'Assigned to the new primary contact' : 'Unassigned: the service no longer has a primary contact' });
    } catch (e) {
      await store.audit({ actor, action: 'issue.reassign_failed', subject: key, detail: String((e as Error).message ?? e) });
    }
  }
  return moved;
}

// ---- sync after a scan ----

/** When an issue changes, records that appeared since the last search are reviewed and reported in its comment. */
async function newDecisionLines(component: InventoryComponent, service: Service, findings: Finding[], key: string): Promise<string[]> {
  const stored = await store.getDecisions<DecisionRecord>(component.id);
  const known = new Set(stored?.candidates.map((c) => c.ref) ?? []);
  const failed: string[] = [];
  const found = await findCandidates(searchTerms(component, findings), 'app', key, failed);
  if (failed.length || !found.some((c) => !known.has(c.ref))) return []; // on a failed search, retry next scan
  const record = await priorDecisions(component, service, findings, key);
  if (!record) return [];
  const judged = new Map(record.judgement?.candidates.map((j) => [j.ref, j]) ?? []);
  const lines = record.candidates
    .filter((c) => !known.has(c.ref) && (!record.judgement || judged.get(c.ref)?.relevant))
    .map((c) => {
      const j = judged.get(c.ref);
      const where = c.url ? ` (${c.url})` : '';
      return j ? `Prior decision found, ${DECISION_LABEL[j.decision]}: ${c.title}${where}: ${j.summary}` : `New related record (not reviewed): ${c.title}${where}`;
    });
  if (lines.length && record.judgement) lines.push(`Recommendation: ${ACTION_LABEL[record.judgement.recommendation.action]}. ${record.judgement.recommendation.reason}`);
  return lines;
}

export interface IssueSync {
  created: number;
  pending: number; // components still to raise, over the per-scan cap
  failed: number;
  updated: Finding[]; // findings whose issueKey changed, to be saved
}

const label = (f: Finding) => `${f.cveId ?? f.advisoryId} (${f.priority})`;

export async function syncIssues(
  r: Reconciled,
  components: Map<string, InventoryComponent>,
  services: Map<string, Service>,
  settings: Settings,
  actor: string,
  expired: Finding[] = [], // findings whose risk acceptance ended in this scan
): Promise<IssueSync> {
  const out: IssueSync = { created: 0, pending: 0, failed: 0, updated: [] };
  const open = [...r.opened, ...r.reopened, ...r.reprioritized.map((x) => x.after), ...r.unchanged];
  const notes = new Map<string, string[]>(); // issue key -> lines for this scan's comment
  const note = (key: string, line: string) => notes.set(key, [...(notes.get(key) ?? []), line]);

  // Changes to findings that already belong to an issue.
  for (const f of r.reopened) if (f.issueKey) note(f.issueKey, `Reported again: ${label(f)}`);
  for (const { before, after } of r.reprioritized) if (after.issueKey) note(after.issueKey, `${label(after)} changed from ${before.priority}: ${after.reasons.join('; ')}`);
  for (const f of r.resolved) if (f.issueKey) note(f.issueKey, `No longer reported for the installed version: ${f.cveId ?? f.advisoryId}`);
  for (const f of expired) if (f.issueKey) note(f.issueKey, `Risk acceptance for ${f.cveId ?? f.advisoryId} ended; it counts toward priority and due date again, with its SLA clock restarted on ${f.slaFrom?.slice(0, 10)}`);

  // New advisories join the component's existing issue; components with none get a new one if anything must be raised.
  const byComponent = new Map<string, Finding[]>();
  for (const f of open) byComponent.set(f.componentId, [...(byComponent.get(f.componentId) ?? []), f]);
  const toRaise: Finding[][] = [];
  for (const findings of byComponent.values()) {
    let key = findings.find((f) => f.issueKey)?.issueKey;
    if (key && !(await issueExists(key))) {
      // Someone deleted the issue: unlink it and raise a new one below.
      for (const f of findings) f.issueKey = null;
      out.updated.push(...findings);
      notes.delete(key);
      await store.audit({ actor, action: 'issue.missing', subject: key, detail: 'The issue no longer exists; raising a new one' });
      key = undefined;
    }
    if (key) {
      for (const f of findings.filter((x) => !x.issueKey)) {
        f.issueKey = key;
        out.updated.push(f);
        note(key, `New advisory: ${label(f)} ${f.summary}`);
      }
    } else if (findings.some((f) => f.action === 'raise' && !isAccepted(f, today())) && components.has(findings[0].componentId) && services.has(findings[0].serviceId)) {
      toRaise.push(findings);
    }
  }
  toRaise.sort((a, b) => byUrgency([...a].sort(byUrgency)[0], [...b].sort(byUrgency)[0]));
  out.pending = Math.max(0, toRaise.length - MAX_ISSUES_PER_SCAN);

  const membersByTeam = new Map<string, Promise<Member[] | null>>();
  const membersOf = (teamAri: string | null) => {
    if (!teamAri || !settings.graphAccountId) return Promise.resolve(null);
    if (!membersByTeam.has(teamAri)) membersByTeam.set(teamAri, teamMembers(teamAri, settings.graphAccountId).catch(() => null));
    return membersByTeam.get(teamAri)!;
  };

  for (const findings of toRaise.slice(0, MAX_ISSUES_PER_SCAN)) {
    const component = components.get(findings[0].componentId)!;
    const service = services.get(findings[0].serviceId)!;
    const subject = `${component.ecosystem}:${component.name}@${component.version}`;
    try {
      const decisions = needsContext(findings) ? await priorDecisions(component, service, findings, null) : null;
      const fields = issueFields(
        component,
        service,
        findings,
        await issueTypeId(service.jiraProjectKey),
        effectiveSla(settings, service.teamAri),
        await membersOf(service.teamAri),
        decisions,
      );
      const key = (await writeIssue('POST', route`/rest/api/3/issue`, fields))!;
      for (const f of findings) f.issueKey = key;
      out.updated.push(...findings);
      out.created++;
      // Saved now, not at the end of the scan: a timeout later must not lead to a duplicate issue.
      await store.saveFindings(findings).catch((e) => console.error(`Saving ${key} on its findings failed`, e));
      await store.audit({ actor, action: 'issue.created', subject, detail: `${key}: ${fields.summary}, due ${fields.duedate}` });
    } catch (e) {
      out.failed++; // issueKey stays unset, so the next scan retries
      await store.audit({ actor, action: 'issue.failed', subject, detail: String((e as Error).message ?? e) });
    }
  }

  // One comment per changed issue; its summary and due date follow the advisories still open.
  for (const [key, lines] of notes) {
    const remaining = open.filter((f) => f.issueKey === key);
    try {
      if (!remaining.length) {
        lines.push(`All advisories for this component are resolved as of ${today()}. Close this issue once the fix is deployed.`);
      } else if (needsContext(remaining)) {
        const component = components.get(remaining[0].componentId);
        const service = services.get(remaining[0].serviceId);
        // A failed search must not cost the change comment itself.
        if (component && service) lines.push(...(await newDecisionLines(component, service, remaining, key).catch((e) => (console.log(`newDecisionLines: ${String(e)}`), []))));
      }
      await refreshIssue(key, remaining, lines, components, services, settings);
      await store.audit({ actor, action: 'issue.updated', subject: key, detail: lines.join(' | ') });
    } catch (e) {
      const message = String((e as Error).message ?? e);
      if (/HTTP 404/.test(message) && remaining.length) {
        // The issue was deleted: unlink it so the next scan raises a new one.
        for (const f of remaining) f.issueKey = null;
        out.updated.push(...remaining);
        await store.audit({ actor, action: 'issue.missing', subject: key, detail: 'The issue no longer exists; a new one will be raised on the next scan' });
      } else {
        await store.audit({ actor, action: 'issue.update_failed', subject: key, detail: message });
      }
    }
  }
  return out;
}
