// Deterministic triage: turns advisory signals and service context into a priority with
// human-readable reasons. No AI here, so every priority can be explained and audited.

export type Exposure = 'public' | 'external' | 'internal';
export type Criticality = 'critical' | 'high' | 'medium' | 'low';
export type Priority = 'P1' | 'P2' | 'P3' | 'P4';

export interface TriageInput {
  cvss: number | null; // 0-10 base score
  epss: number | null; // 0-1 probability of exploitation in the next 30 days
  kev: boolean; // listed in the CISA Known Exploited Vulnerabilities catalog
  exposure: Exposure;
  criticality: Criticality;
}

export interface TriageResult {
  priority: Priority;
  score: number; // adjusted 0-10 score the priority was derived from
  action: 'raise' | 'record'; // raise = Jira issue; record = audit + digest only
  reasons: string[];
}

const EXPOSURE_WEIGHT: Record<Exposure, number> = { public: 1, external: 0.85, internal: 0.75 };
const CRITICALITY_WEIGHT: Record<Criticality, number> = { critical: 1, high: 0.9, medium: 0.8, low: 0.7 };
const ORDER: Priority[] = ['P1', 'P2', 'P3', 'P4'];
const ASSUMED_CVSS = 5;
const EPSS_BUMP = 0.1; // top few percent of all CVEs
const EPSS_NEGLIGIBLE = 0.01;

function fromScore(score: number): Priority {
  if (score >= 8) return 'P1';
  if (score >= 6) return 'P2';
  if (score >= 3.5) return 'P3';
  return 'P4';
}

export function triage(input: TriageInput): TriageResult {
  const reasons: string[] = [];
  let cvss = input.cvss;
  if (cvss === null) {
    cvss = ASSUMED_CVSS;
    reasons.push(`No CVSS score published; assumed ${ASSUMED_CVSS.toFixed(1)}`);
  } else {
    reasons.push(`CVSS ${cvss.toFixed(1)}`);
  }

  const score = Math.round(cvss * EXPOSURE_WEIGHT[input.exposure] * CRITICALITY_WEIGHT[input.criticality] * 10) / 10;
  reasons.push(`${input.exposure} exposure, ${input.criticality} criticality: adjusted score ${score.toFixed(1)}`);
  let priority = fromScore(score);

  if (input.kev) {
    priority = 'P1';
    reasons.push('Listed in CISA KEV: known to be exploited in the wild');
  } else if (input.epss !== null && input.epss >= EPSS_BUMP && priority !== 'P1') {
    priority = ORDER[ORDER.indexOf(priority) - 1];
    reasons.push(`EPSS ${(input.epss * 100).toFixed(1)}%: exploitation likely, priority raised one level`);
  }

  const negligible = !input.kev && (input.epss ?? 0) < EPSS_NEGLIGIBLE;
  const action = priority === 'P4' && negligible ? 'record' : 'raise';
  if (action === 'record') reasons.push('Low priority and no exploitation signal: recorded, no issue raised');

  return { priority, score, action, reasons };
}
