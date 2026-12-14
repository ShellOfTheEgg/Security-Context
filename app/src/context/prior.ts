// Search, judge and store prior decisions for one component's open advisories.
import type { Finding, InventoryComponent, Service } from '../model';
import * as store from '../store';
import { Candidate, findCandidates, searchTerms, Terms } from './decisions';
import { judge, Judgement } from './judge';

export interface DecisionRecord {
  at: string;
  terms: Terms;
  candidates: Candidate[];
  judgement: Judgement | null; // null: nothing found, or the AI step failed (records are listed unjudged)
  unavailable?: string[]; // sources whose search failed this time
}

/** Searches as the app (background job). Never throws: a failure means no section, not a failed issue. */
export async function priorDecisions(component: InventoryComponent, service: Service, findings: Finding[], excludeKey: string | null): Promise<DecisionRecord | null> {
  try {
    const terms = searchTerms(component, findings);
    const failed: string[] = [];
    const candidates = await findCandidates(terms, 'app', excludeKey, failed);
    const judgement = await judge(
      {
        package: `${component.ecosystem}:${component.name}@${component.version}`,
        service: service.name,
        exposure: service.exposure,
        criticality: service.criticality,
        advisories: findings.map((f) => ({ id: f.cveId ?? f.advisoryId, priority: f.priority, summary: f.summary })),
      },
      candidates,
    );
    const record: DecisionRecord = { at: new Date().toISOString(), terms, candidates, judgement, ...(failed.length ? { unavailable: failed } : {}) };
    // A partial result is shown but not stored, so it never replaces a complete earlier one.
    if (!failed.length) await store.saveDecisions(component.id, record);
    return record;
  } catch (e) {
    console.log(`priorDecisions failed for ${component.name}: ${String(e)}`);
    return null;
  }
}
