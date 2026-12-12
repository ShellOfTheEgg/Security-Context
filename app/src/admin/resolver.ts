// Backend for the Jira admin page. Every call re-checks that the caller is a Jira administrator.
import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { discoverTeams, teamMembers, teamsBySpace, Team } from '../graph';
import { parseAcceptance, parseComponent, parseService, parseSla, ValidationError } from '../model';
import { Queue } from '@forge/events';
import { acceptRisk, revokeRisk } from '../acceptance';
import { publishDigest } from '../digest';
import { loadSample } from '../sample';
import { load } from '../index';
import { reassignIssues } from '../jira/issues';
import { allOpen } from '../rovo/context';
import { getSpace, listSpaces } from '../confluence';
import * as store from '../store';

// Manual scans run in a queue consumer (15-minute limit) instead of the 25 seconds a UI call gets.
const scanQueue = new Queue({ key: 'scan-queue' });

interface Ctx {
  accountId: string;
  cloudId: string;
}

async function requireAdmin(context: Ctx): Promise<void> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  const body = (await res.json()) as { permissions?: { ADMINISTER?: { havePermission?: boolean } } };
  if (!res.ok || !body.permissions?.ADMINISTER?.havePermission) {
    throw new Error(`Only Jira administrators can manage Security Context (account ${context.accountId}).`);
  }
}

// Wraps a handler: admin check first, validation errors returned as messages the page can show.
function admin<P, R>(fn: (payload: P, context: Ctx) => Promise<R>) {
  return async ({ payload, context }: { payload: P; context: Record<string, unknown> }) => {
    const ctx = context as unknown as Ctx;
    await requireAdmin(ctx);
    try {
      return { ok: true as const, data: await fn(payload, ctx) };
    } catch (e) {
      if (e instanceof ValidationError) return { ok: false as const, error: e.message };
      throw e;
    }
  };
}

// The first admin to save anything becomes the identity for background Teamwork Graph reads.
async function claimGraphIdentityIfUnset(accountId: string) {
  const settings = await store.getSettings();
  if (!settings.graphAccountId) await store.saveSettings({ ...settings, graphAccountId: accountId });
}

const resolver = new Resolver();

resolver.define(
  'getState',
  admin(async () => {
    const [settings, services, components] = await Promise.all([store.getSettings(), store.listServices(), store.listComponents()]);
    return { settings, services, components };
  }),
);

resolver.define(
  'listProjects',
  admin(async () => {
    const res = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=100&orderBy=name`);
    if (!res.ok) throw new Error(`Jira project search returned ${res.status}`);
    const body = (await res.json()) as { values: { id: string; key: string; name: string }[] };
    return body.values.map(({ id, key, name }) => ({ id, key, name }));
  }),
);

// Teams the admin belongs to, plus teams linked to the chosen Jira project (marked as suggested).
resolver.define(
  'teamOptions',
  admin(async (payload: { projectId?: string }, context) => {
    const [mine, linked] = await Promise.all([
      discoverTeams(context.accountId),
      payload?.projectId && /^\d+$/.test(payload.projectId) ? teamsBySpace(context.cloudId, payload.projectId) : Promise.resolve([] as Team[]),
    ]);
    const linkedAris = new Set(linked.map((t) => t.ari));
    const all = [...linked, ...mine.filter((t) => !linkedAris.has(t.ari))];
    return all.map((t) => ({ ...t, suggested: linkedAris.has(t.ari) }));
  }),
);

resolver.define(
  'teamMembers',
  admin(async (payload: { teamAri?: string }) => {
    if (!payload?.teamAri?.startsWith('ari:cloud:identity::team/')) throw new ValidationError('teamAri is not valid');
    return teamMembers(payload.teamAri);
  }),
);

resolver.define(
  'saveService',
  admin(async (payload: unknown, context) => {
    const { service, expectedRevision } = parseService(payload);
    // shortcut: name uniqueness is a read-then-write check, so two admins creating the same name at the same instant both succeed; harmless (ids differ), revisit if names become keys.
    if ((await store.listServices()).some((s) => s.id !== service.id && s.name.toLowerCase() === service.name.toLowerCase())) {
      throw new ValidationError(`A service named ${service.name} already exists`);
    }
    const before = expectedRevision === null ? undefined : await store.getService(service.id);
    if (expectedRevision === null) await store.createService(service);
    else await store.updateService(service, expectedRevision);
    await claimGraphIdentityIfUnset(context.accountId);
    // The primary contact gets issues assigned, so the audit names it and says when it changed.
    const contactName = service.contactAccountId
      ? ((await teamMembers(service.teamAri!).catch(() => [])).find((m) => m.accountId === service.contactAccountId)?.name ?? 'a team member')
      : 'none';
    const contactChanged = before !== undefined && before.contactAccountId !== service.contactAccountId;
    if (contactChanged) await reassignIssues(service.id, before.contactAccountId, service.contactAccountId, await store.findingsByStatus('open'), context.accountId);
    await store.audit({
      actor: context.accountId,
      action: expectedRevision === null ? 'service.created' : 'service.updated',
      subject: service.name,
      detail: `project ${service.jiraProjectKey}, team ${service.teamName ?? 'none'}, primary contact ${contactName}${contactChanged ? ' (changed)' : ''}, ${service.exposure}/${service.criticality}`,
    });
    return service;
  }),
);

resolver.define(
  'deleteService',
  admin(async (payload: { id?: string; revision?: number }, context) => {
    const service = typeof payload?.id === 'string' ? await store.getService(payload.id) : undefined;
    if (!service) throw new ValidationError('Service not found');
    if (typeof payload.revision !== 'number') throw new ValidationError('revision is required');
    if ((await store.componentsOfService(service.id)).length) {
      throw new ValidationError(`Remove the components of ${service.name} first`);
    }
    await store.deleteService(service.id, payload.revision);
    await store.audit({ actor: context.accountId, action: 'service.deleted', subject: service.name, detail: '' });
    return true;
  }),
);

resolver.define(
  'saveComponent',
  admin(async (payload: unknown, context) => {
    const services = await store.listServices();
    const component = parseComponent(payload, new Set(services.map((s) => s.id)));
    await store.createComponent(component); // atomic: fails if this package is already listed for the service
    await claimGraphIdentityIfUnset(context.accountId);
    await store.audit({
      actor: context.accountId,
      action: 'component.added',
      subject: `${component.ecosystem}:${component.name}@${component.version}`,
      detail: `service ${services.find((s) => s.id === component.serviceId)?.name}`,
    });
    return component;
  }),
);

resolver.define(
  'deleteComponent',
  admin(async (payload: { id?: string }, context) => {
    const component = typeof payload?.id === 'string' ? await store.getComponent(payload.id) : undefined;
    if (!component) throw new ValidationError('Component not found');
    await store.deleteComponent(component.id);
    await store.audit({
      actor: context.accountId,
      action: 'component.removed',
      subject: `${component.ecosystem}:${component.name}@${component.version}`,
      detail: '',
    });
    return true;
  }),
);

// Saving settings also makes the saving admin the identity for background Teamwork Graph reads.
resolver.define(
  'saveSettings',
  admin(async (payload: unknown, context) => {
    const sla = parseSla(payload);
    const spaceId = (payload as { digestSpaceId?: unknown } | null)?.digestSpaceId;
    let digestSpace = null;
    if (spaceId !== undefined && spaceId !== null && spaceId !== '') {
      if (typeof spaceId !== 'string' || !/^\d{1,20}$/.test(spaceId)) throw new ValidationError('digestSpaceId is not valid');
      digestSpace = await getSpace(spaceId);
      if (!digestSpace) throw new ValidationError('That Confluence space was not found, or the app cannot see it');
    }
    const settings = { ...(await store.getSettings()), ...sla, digestSpace, graphAccountId: context.accountId };
    await store.saveSettings(settings);
    await store.audit({
      actor: context.accountId,
      action: 'settings.updated',
      subject: 'SLA and owner lookup identity',
      detail: `default SLA ${JSON.stringify(sla.defaultSla)}, ${Object.keys(sla.teamSla).length} team override(s), digest space ${digestSpace?.key ?? 'none'}`,
    });
    return settings;
  }),
);

// ---- findings and risk acceptance (F1) ----

const findingIds = (payload: unknown): string[] => {
  const ids = (payload as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every((id) => typeof id === 'string' && /^[0-9a-f]{40}$/.test(id))) {
    throw new ValidationError('Select one or more findings');
  }
  return ids;
};

resolver.define(
  'listFindings',
  admin(async () => allOpen(await load())),
);

resolver.define(
  'acceptRisk',
  admin(async (payload: unknown, context) => {
    const ids = findingIds(payload);
    return acceptRisk(ids, parseAcceptance(payload, new Date().toISOString().slice(0, 10)), context.accountId);
  }),
);

resolver.define(
  'revokeRisk',
  admin(async (payload: unknown, context) => revokeRisk(findingIds(payload), context.accountId)),
);

// Sample data, then a scan a minute later (so Confluence has indexed the sample decision page).
resolver.define(
  'loadSample',
  admin(async (payload: unknown, context) => {
    const p = (payload ?? {}) as { jiraProjectKey?: unknown; teamAri?: unknown; teamName?: unknown };
    const result = await loadSample(
      {
        jiraProjectKey: typeof p.jiraProjectKey === 'string' ? p.jiraProjectKey : '',
        teamAri: typeof p.teamAri === 'string' ? p.teamAri : null,
        teamName: typeof p.teamName === 'string' ? p.teamName : null,
      },
      context.accountId,
    );
    await claimGraphIdentityIfUnset(context.accountId);
    await scanQueue.push({ body: { actor: context.accountId }, delayInSeconds: 60 });
    return result;
  }),
);

resolver.define(
  'publishDigest',
  admin(async (_payload: unknown, context) => {
    const url = await publishDigest(context.accountId);
    if (!url && !(await store.getSettings()).digestSpace) throw new ValidationError('Choose a Confluence space and save settings first');
    return { url };
  }),
);

resolver.define(
  'listSpaces',
  admin(async () => listSpaces()),
);

// Same scan as the daily job, queued so it is not cut off by the 25-second limit of UI calls. The admin is the audit actor.
resolver.define(
  'runScan',
  admin(async (_payload: unknown, context) => {
    await scanQueue.push({ body: { actor: context.accountId } });
    return { queued: true };
  }),
);

resolver.define(
  'listAudit',
  admin(async (payload: { cursor?: string }) => store.listAudit(50, payload?.cursor)),
);

export const handler = resolver.getDefinitions();
