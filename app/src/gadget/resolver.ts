// Backend for the Security Context dashboard gadget: read-only, limited to services in projects the viewer can browse.
import Resolver from '@forge/resolver';
import { loadForUser } from '../index';
import { allOpen, Data, lastScan, teamCounts } from '../rovo/context';

export interface GadgetConfig {
  team: string | null;
  service: string | null;
}

/** Pure: the gadget's numbers. `config` narrows to one team and/or service (exact names, picked in the gadget settings). */
export function dashboardSummary(d: Data, config: GadgetConfig) {
  const everything = allOpen(d);
  const items = everything.filter((i) => (!config.team || i.owningTeam === config.team) && (!config.service || i.service === config.service));
  const active = items.filter((i) => !i.riskAccepted);
  const soon = new Date(Date.parse(d.today) + 14 * 86_400_000).toISOString().slice(0, 10);
  const count = (p: string) => active.filter((i) => i.priority === p).length;
  return {
    open: active.length,
    overdue: active.filter((i) => i.overdue).length,
    accepted: items.length - active.length,
    byPriority: { P1: count('P1'), P2: count('P2'), P3: count('P3'), P4: count('P4') },
    teams: teamCounts(items),
    overdueTop: active.filter((i) => i.overdue).slice(0, 5), // allOpen sorts overdue first, then by priority
    endingSoon: items.filter((i) => i.riskAccepted && i.riskAccepted.until <= soon).sort((a, b) => a.riskAccepted!.until.localeCompare(b.riskAccepted!.until)),
    lastScan: lastScan(d),
    // Choices for the settings form: only what the viewer can see.
    options: {
      teams: [...new Set(d.services.flatMap((s) => (s.teamName ? [s.teamName] : [])))].sort(),
      services: d.services.map((s) => s.name).sort(),
    },
  };
}

const name = (v: unknown) => (typeof v === 'string' && v.trim() && v.length <= 200 ? v.trim() : null);

const resolver = new Resolver();

resolver.define('getSummary', async ({ payload }: { payload?: Record<string, unknown> }) => {
  const d = await loadForUser();
  if (!d) return { ok: false as const, error: 'Could not check which Jira projects you can browse. Reload the dashboard; if this persists, ask a Jira admin to check the app is installed.' };
  return { ok: true as const, data: dashboardSummary(d, { team: name(payload?.team), service: name(payload?.service) }) };
});

export const handler = resolver.getDefinitions();
