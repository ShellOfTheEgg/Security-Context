// Rovo action handlers. Each export is referenced by a `function` entry in manifest.yml.
import api, { route } from '@forge/api';
import { acceptRisk, canAccept } from './acceptance';
import { findCandidates, searchTerms } from './context/decisions';
import type { DecisionRecord } from './context/prior';
import { teamMembers } from './graph';
import { isAccepted, MAX_ACCEPTANCE_DAYS, parseAcceptance, ValidationError } from './model';
import { Data, isAdvisoryId, matchComponents, openRisks, restrictTo, securityContext, visibleDecisions } from './rovo/context';
import * as store from './store';

export async function load(): Promise<Data> {
  const [services, components, open, settings] = await Promise.all([store.listServices(), store.listComponents(), store.findingsByStatus('open'), store.getSettings()]);
  return { services, components, open, settings, today: new Date().toISOString().slice(0, 10) };
}

/** Jira projects the asking user can browse (project search as the user returns only those); null when that cannot be checked. */
async function browsableProjects(): Promise<Set<string> | null> {
  const keys = new Set<string>();
  for (let startAt = 0; startAt < 1000; startAt += 100) {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/project/search?maxResults=100&startAt=${startAt}`)
      .catch((e) => (console.log(`browsableProjects: ${String(e)}`), null));
    if (!res?.ok) {
      if (startAt === 0) return null; // no access check, no answer: never fall back to the app's own access
      break;
    }
    const body = (await res.json()) as { values?: { key: string }[]; isLast?: boolean };
    (body.values ?? []).forEach((p) => keys.add(p.key));
    if (body.isLast !== false) break;
  }
  return keys;
}

/** Rovo and MCP answer only about services in Jira projects the asking user can browse. */
export async function loadForUser(): Promise<Data | null> {
  const projects = await browsableProjects();
  return projects ? restrictTo(await load(), projects) : null;
}

// Happens mostly from external MCP clients before the user has granted the app consent.
export const NO_ACCESS =
  'Could not check which Jira projects you can browse, so no security data is shown. If you are using an external MCP client, reconnect it and grant the Security Context app access when asked, then try again.';

/** The calling user: Rovo puts it under principal, other callers at the top level. */
const callerId = (context?: Record<string, unknown>) =>
  (context?.principal as { accountId?: string } | undefined)?.accountId ?? (typeof context?.accountId === 'string' ? context.accountId : undefined);

const text = (v: unknown) => (typeof v === 'string' ? v : '');

export async function getSecurityContext(payload: Record<string, unknown>) {
  const query = text(payload?.component).trim();
  if (!query) return 'No component or advisory was given. Ask the user which package (for example lodash) or advisory (for example CVE-2021-44228) to check.';
  const data = await loadForUser();
  if (!data) return NO_ACCESS;
  const result = securityContext(query, data);
  if (!result.inInventory) return result;
  // Team members as the asking user: they see only the teams and people they are allowed to see.
  const components = await Promise.all(
    result.components.map(async (c) => {
      const component = data.components.find((x) => x.id === c.componentId)!;
      const findings = data.open.filter((f) => f.componentId === c.componentId);
      const [members, live, stored] = await Promise.all([
        c.service.teamAri ? teamMembers(c.service.teamAri).catch(() => null) : Promise.resolve(null),
        findings.length ? findCandidates(searchTerms(component, findings), 'user') : Promise.resolve([]),
        store.getDecisions<DecisionRecord>(c.componentId),
      ]);
      // One unambiguous contact field: the model must not pick a name from the member list itself.
      const contactId = c.service.primaryContactAccountId;
      const contact = contactId ? members?.find((m) => m.accountId === contactId) : undefined;
      const { primaryContactAccountId: _, teamAri: __, ...service } = c.service;
      return {
        ...c,
        service: {
          ...service,
          primaryContact: !contactId ? 'not set' : contact ? contact.name : 'set, but not visible to you',
          teamMembers: members?.map((m) => m.name) ?? 'not visible to you',
        },
        priorDecisions: findings.length ? visibleDecisions(live, stored) : null,
      };
    }),
  );
  return { ...result, components };
}

export async function listOpenRisks(payload: Record<string, unknown>) {
  const data = await loadForUser();
  if (!data) return NO_ACCESS;
  return openRisks({ service: text(payload?.service), team: text(payload?.team), priority: text(payload?.priority) }, data);
}


/**
 * Accepts the risk of one advisory, or all open advisories of a package in one service, for a number of days.
 * Allowed for members of the owning team and Jira admins; Rovo asks the user to confirm before calling it.
 */
export async function acceptRiskAction(payload: Record<string, unknown>, context?: Record<string, unknown>) {
  const accountId = callerId(context);
  if (!accountId) return 'I cannot tell who is asking, so I cannot record a risk acceptance. Ask a Jira admin to use the Findings tab in Security Context.';
  const query = text(payload?.component).trim();
  const advisory = text(payload?.advisory).trim().toUpperCase();
  const serviceFilter = text(payload?.service).trim().toLowerCase();
  const days = Number(payload?.days);
  if (!query) return 'Ask which package (or advisory) the risk acceptance is for.';
  if (!Number.isInteger(days) || days < 1 || days > MAX_ACCEPTANCE_DAYS) return `Ask for how many days to accept the risk: a whole number from 1 to ${MAX_ACCEPTANCE_DAYS}.`;

  const d = await loadForUser();
  if (!d) return NO_ACCESS;
  const services = new Map(d.services.map((x) => [x.id, x]));
  const matches = (f: { cveId: string | null; advisoryId: string }, id: string) => f.cveId?.toUpperCase() === id || f.advisoryId.toUpperCase() === id;
  const componentIds = new Set(
    isAdvisoryId(query) ? d.open.filter((f) => matches(f, query.toUpperCase())).map((f) => f.componentId) : matchComponents(query, d.components).map((c) => c.id),
  );
  const targets = d.open.filter(
    (f) =>
      componentIds.has(f.componentId) &&
      !isAccepted(f, d.today) &&
      (!advisory || matches(f, advisory)) &&
      (!isAdvisoryId(query) || matches(f, query.toUpperCase())) &&
      (!serviceFilter || services.get(f.serviceId)?.name.toLowerCase().includes(serviceFilter)),
  );
  if (!targets.length) return `There is no open, unaccepted finding matching ${query}${advisory ? ` ${advisory}` : ''}${serviceFilter ? ` in ${serviceFilter}` : ''}.`;

  const serviceIds = [...new Set(targets.map((f) => f.serviceId))];
  if (serviceIds.length > 1) {
    return `${query} has open findings in several services: ${serviceIds.map((id) => services.get(id)!.name).join(', ')}. Ask which service the acceptance is for, then call again with service set.`;
  }
  const service = services.get(serviceIds[0])!;
  if (!(await canAccept(accountId, service))) {
    return `Only members of ${service.teamName ?? 'the owning team'} or Jira admins can accept risks for ${service.name}. Nothing was changed.`;
  }
  try {
    const until = new Date(Date.parse(d.today) + days * 86_400_000).toISOString().slice(0, 10);
    const input = parseAcceptance({ reason: text(payload?.reason), until }, d.today);
    const result = await acceptRisk(targets.map((f) => f.id), input, accountId);
    return {
      accepted: result.changed,
      service: service.name,
      advisories: targets.map((f) => f.cveId ?? f.advisoryId),
      until,
      jiraIssuesUpdated: result.issues,
      note: 'Recorded in the audit log and commented on the Jira issue. When it ends, the daily scan puts these advisories back under the SLA.',
    };
  } catch (e) {
    if (e instanceof ValidationError) return `Not recorded: ${e.message}`;
    throw e;
  }
}
