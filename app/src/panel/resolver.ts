// Backend for the Security Context panel on Jira issues. Anyone who can open the issue can read it;
// accepting or revoking needs the same rights as in Rovo (owning team or Jira admin).
import Resolver from '@forge/resolver';
import { acceptRisk, canAccept, revokeRisk } from '../acceptance';
import type { DecisionRecord } from '../context/prior';
import { load } from '../index';
import { ACTION_LABEL, DECISION_LABEL } from '../jira/issues';
import { isAccepted, parseAcceptance, ValidationError } from '../model';
import { allOpen, Data } from '../rovo/context';
import * as store from '../store';

interface Ctx {
  accountId: string;
  extension?: { issue?: { key?: string } };
}

/** The issue's open findings and its service. The key comes from the Forge context, never from the page. */
function forIssue(d: Data, key: string) {
  const open = d.open.filter((f) => f.issueKey === key);
  const service = d.services.find((s) => s.id === open[0]?.serviceId) ?? null;
  return { open, service };
}

export function panelView(d: Data, key: string, decisions: DecisionRecord | null, mayAccept: boolean) {
  const { open, service } = forIssue(d, key);
  if (!open.length || !service) return { tracked: false as const };
  const ids = new Set(open.map((f) => f.id));
  const judged = decisions?.judgement;
  const byRef = new Map(decisions?.candidates.map((c) => [c.ref, c]) ?? []);
  return {
    tracked: true as const,
    service: { name: service.name, team: service.teamName, contactAccountId: service.contactAccountId },
    rows: allOpen({ ...d, open }).filter((r) => ids.has(r.id)),
    decisions: judged
      ? {
          recommendation: `${ACTION_LABEL[judged.recommendation.action]}: ${judged.recommendation.reason}`,
          records: judged.candidates
            .filter((j) => j.relevant && byRef.has(j.ref))
            .map((j) => ({ title: byRef.get(j.ref)!.title, url: byRef.get(j.ref)!.url, decision: DECISION_LABEL[j.decision], summary: j.summary })),
        }
      : null,
    canAccept: mayAccept,
  };
}

const resolver = new Resolver();

// Same shape as the admin page: validation errors come back as messages, anything else throws.
function handle<R>(fn: (payload: Record<string, unknown>, ctx: Ctx, key: string) => Promise<R>) {
  return async ({ payload, context }: { payload: Record<string, unknown>; context: Record<string, unknown> }) => {
    const ctx = context as unknown as Ctx;
    const key = ctx.extension?.issue?.key;
    try {
      if (!key) throw new ValidationError('Open this panel from a Jira issue');
      return { ok: true as const, data: await fn(payload ?? {}, ctx, key) };
    } catch (e) {
      if (e instanceof ValidationError) return { ok: false as const, error: e.message };
      throw e;
    }
  };
}

resolver.define(
  'getPanel',
  handle(async (_p, ctx, key) => {
    const d = await load();
    const { open, service } = forIssue(d, key);
    if (!open.length || !service) return { tracked: false as const };
    const [decisions, mayAccept] = await Promise.all([store.getDecisions<DecisionRecord>(open[0].componentId), canAccept(ctx.accountId, service)]);
    return panelView(d, key, decisions ?? null, mayAccept);
  }),
);

/** Only findings tracked by this issue, and only for people allowed to accept for its service. */
export async function authorize(payload: Record<string, unknown>, ctx: Ctx, key: string, accepting = false) {
  const d = await load();
  const { open, service } = forIssue(d, key);
  const mine = new Set(open.map((f) => f.id));
  const ids = payload.ids;
  if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === 'string' && mine.has(id))) throw new ValidationError('Those findings are not tracked by this issue. Reload the panel.');
  if (!service || !(await canAccept(ctx.accountId, service))) {
    throw new ValidationError(`Only members of ${service?.teamName ?? 'the owning team'} or Jira admins can accept or revoke risks here.`);
  }
  // Re-accepting would quietly extend the 90-day limit; revoking first leaves a visible trail.
  if (accepting && open.some((f) => ids.includes(f.id) && isAccepted(f, d.today))) throw new ValidationError('That risk is already accepted. Revoke it first to change the reason or date.');
  return ids as string[];
}

resolver.define(
  'acceptRisk',
  handle(async (p, ctx, key) => acceptRisk(await authorize(p, ctx, key, true), parseAcceptance(p, new Date().toISOString().slice(0, 10)), ctx.accountId)),
);

resolver.define(
  'revokeRisk',
  handle(async (p, ctx, key) => revokeRisk(await authorize(p, ctx, key), ctx.accountId)),
);

export const handler = resolver.getDefinitions();
