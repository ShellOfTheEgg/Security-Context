// Pure scan bookkeeping: compares what this scan observed with stored findings.
import type { Finding } from '../model';

export type Observation = Omit<Finding, 'status' | 'firstSeen' | 'lastSeen' | 'resolvedAt' | 'issueKey' | 'acceptance' | 'slaFrom'>;

export interface Reconciled {
  opened: Finding[]; // first time seen
  reopened: Finding[]; // seen again after being resolved
  reprioritized: { before: Finding; after: Finding }[];
  unchanged: Finding[]; // still open, same priority (lastSeen refreshed)
  resolved: Finding[]; // open before, not observed now
}

export function reconcile(existing: Finding[], observed: Observation[], now: string): Reconciled {
  const byId = new Map(existing.map((f) => [f.id, f]));
  const seen = new Set<string>();
  const out: Reconciled = { opened: [], reopened: [], reprioritized: [], unchanged: [], resolved: [] };

  for (const o of observed) {
    seen.add(o.id);
    const prev = byId.get(o.id);
    if (!prev) {
      out.opened.push({ ...o, status: 'open', firstSeen: now, lastSeen: now, resolvedAt: null, issueKey: null, acceptance: null, slaFrom: null });
      continue;
    }
    const next: Finding = { ...prev, ...o, status: 'open', lastSeen: now, resolvedAt: null };
    if (prev.status === 'resolved') out.reopened.push(next);
    else if (prev.priority !== next.priority) out.reprioritized.push({ before: prev, after: next });
    else out.unchanged.push(next);
  }
  for (const prev of existing) {
    if (prev.status === 'open' && !seen.has(prev.id)) out.resolved.push({ ...prev, status: 'resolved', resolvedAt: now });
  }
  return out;
}
