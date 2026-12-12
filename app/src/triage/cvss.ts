// CVSS v3.x base score from a vector string, per the FIRST CVSS v3.1 specification (section 7).

const AV: Record<string, number> = { N: 0.85, A: 0.62, L: 0.55, P: 0.2 };
const AC: Record<string, number> = { L: 0.77, H: 0.44 };
const UI: Record<string, number> = { N: 0.85, R: 0.62 };
const CIA: Record<string, number> = { H: 0.56, L: 0.22, N: 0 };
const PR_UNCHANGED: Record<string, number> = { N: 0.85, L: 0.62, H: 0.27 };
const PR_CHANGED: Record<string, number> = { N: 0.85, L: 0.68, H: 0.5 };

// Spec Appendix A: round up to one decimal, avoiding floating point artifacts.
function roundUp(value: number): number {
  const int = Math.round(value * 100000);
  return int % 10000 === 0 ? int / 100000 : (Math.floor(int / 10000) + 1) / 10;
}

/** Returns the base score (0-10) or null if the vector is not a complete CVSS 3.x base vector. */
export function cvss3BaseScore(vector: string): number | null {
  const parts = vector.trim().split('/');
  if (!/^CVSS:3\.[01]$/.test(parts[0] ?? '')) return null;
  const m: Record<string, string> = {};
  for (const part of parts.slice(1)) {
    const [key, value] = part.split(':');
    if (key && value) m[key] = value;
  }
  const changed = m.S === 'C';
  if (m.S !== 'U' && !changed) return null;
  const av = AV[m.AV], ac = AC[m.AC], ui = UI[m.UI];
  const pr = (changed ? PR_CHANGED : PR_UNCHANGED)[m.PR];
  const c = CIA[m.C], i = CIA[m.I], a = CIA[m.A];
  if ([av, ac, ui, pr, c, i, a].some((v) => v === undefined)) return null;

  const iss = 1 - (1 - c) * (1 - i) * (1 - a);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * Math.pow(iss - 0.02, 15) : 6.42 * iss;
  if (impact <= 0) return 0;
  const exploitability = 8.22 * av * ac * pr * ui;
  return roundUp(Math.min((changed ? 1.08 : 1) * (impact + exploitability), 10));
}
