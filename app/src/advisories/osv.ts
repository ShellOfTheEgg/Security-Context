// OSV.dev client (https://google.github.io/osv.dev/api/) and normalization to our Advisory shape.
import { fetch } from '@forge/api';
import { cvss3BaseScore } from '../triage/cvss';
import { compareVersions } from './versions';

export interface Component {
  name: string;
  ecosystem: string; // OSV ecosystem name: npm, PyPI, Maven, NuGet, Go, RubyGems, crates.io
  version: string;
}

export interface Advisory {
  id: string; // OSV id, e.g. GHSA-p6mc-m468-83gw
  cveId: string | null;
  aliases: string[]; // other ids for the same issue (CVE, GHSA, PYSEC...)
  summary: string;
  cvss: number | null;
  cvssSource: 'vector' | 'label' | 'none';
  cvssVector: string | null;
  fixedVersion: string | null; // lowest fixed version above the installed one
  references: string[];
  modified: string;
}

// OSV schema subset we read (https://ossf.github.io/osv-schema/).
export interface OsvVuln {
  id: string;
  aliases?: string[];
  summary?: string;
  details?: string;
  modified?: string;
  withdrawn?: string;
  severity?: { type: string; score: string }[];
  database_specific?: { severity?: string };
  affected?: {
    package?: { name?: string; ecosystem?: string };
    ranges?: { type: string; events: Record<string, string>[] }[];
  }[];
  references?: { url: string }[];
}

// Approximate midpoints when only a qualitative label is published (e.g. GHSA with a CVSS 4.0 vector only).
const LABEL_SCORE: Record<string, number> = { CRITICAL: 9.5, HIGH: 8, MODERATE: 5.5, MEDIUM: 5.5, LOW: 2.5 };

export function normalizeOsvVuln(vuln: OsvVuln, component: Component): Advisory {
  const vector = vuln.severity?.find((s) => s.type === 'CVSS_V3')?.score ?? null;
  const fromVector = vector ? cvss3BaseScore(vector) : null;
  const label = vuln.database_specific?.severity?.toUpperCase();
  const fromLabel = label ? LABEL_SCORE[label] ?? null : null;

  const fixed = (vuln.affected ?? [])
    // PyPI, NuGet and crates.io names are case-insensitive, and OSV may spell them differently than the user did.
    .filter((a) => a.package?.name?.toLowerCase() === component.name.toLowerCase() && a.package?.ecosystem === component.ecosystem)
    .flatMap((a) => a.ranges ?? [])
    .filter((r) => r.type !== 'GIT')
    .flatMap((r) => r.events.map((e) => e.fixed).filter((f): f is string => Boolean(f)))
    .filter((f) => compareVersions(f, component.version) > 0)
    .sort(compareVersions);

  return {
    id: vuln.id,
    cveId: vuln.aliases?.find((a) => a.startsWith('CVE-')) ?? (vuln.id.startsWith('CVE-') ? vuln.id : null),
    aliases: vuln.aliases ?? [],
    summary: (vuln.summary || vuln.details?.split('\n')[0] || vuln.id).slice(0, 200), // details can be a paragraph; Jira caps descriptions at 32k
    cvss: fromVector ?? fromLabel,
    cvssSource: fromVector !== null ? 'vector' : fromLabel !== null ? 'label' : 'none',
    cvssVector: vector,
    fixedVersion: fixed[0] ?? null,
    references: (vuln.references ?? []).map((r) => r.url).slice(0, 5),
    modified: vuln.modified ?? '',
  };
}

const QUALITY = { vector: 0, label: 1, none: 2 };

/**
 * One advisory per real issue: OSV often returns the same CVE twice (e.g. GHSA and PYSEC records for PyPI).
 * Keeps the record with the best score source, preferring GHSA, so the choice is stable between scans.
 */
export function dedupeAdvisories(advisories: Advisory[]): Advisory[] {
  const ranked = [...advisories].sort(
    (a, b) => QUALITY[a.cvssSource] - QUALITY[b.cvssSource] || Number(b.id.startsWith('GHSA-')) - Number(a.id.startsWith('GHSA-')) || a.id.localeCompare(b.id),
  );
  const seen = new Set<string>();
  return ranked.filter((a) => {
    const names = [a.id, ...a.aliases, ...(a.cveId ? [a.cveId] : [])];
    if (names.some((n) => seen.has(n))) return false;
    names.forEach((n) => seen.add(n));
    return true;
  });
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`OSV ${url} returned ${res.status}`);
  return (await res.json()) as T;
}

/** Advisories affecting each component, keyed by `${ecosystem}:${name}@${version}`. */
export async function fetchAdvisories(components: Component[]): Promise<Map<string, Advisory[]>> {
  // shortcut: ignores querybatch pagination (next_page_token), which only triggers past ~1000 vulns per query; add if inventories get that large.
  const batch = await postJson<{ results: { vulns?: { id: string }[] }[] }>('https://api.osv.dev/v1/querybatch', {
    queries: components.map((c) => ({ package: { name: c.name, ecosystem: c.ecosystem }, version: c.version })),
  });
  const ids = [...new Set(batch.results.flatMap((r) => (r.vulns ?? []).map((v) => v.id)))];
  const details = new Map<string, OsvVuln>();
  // Batches of 20: one old package can have 60+ advisories, and the platform limits concurrent requests.
  for (let i = 0; i < ids.length; i += 20) {
    await Promise.all(
      ids.slice(i, i + 20).map(async (id) => {
        // One retry: a single transient error would otherwise fail the whole scan.
        let res = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`);
        if (!res.ok) res = await fetch(`https://api.osv.dev/v1/vulns/${encodeURIComponent(id)}`);
        if (!res.ok) throw new Error(`OSV vuln ${id} returned ${res.status}`);
        details.set(id, (await res.json()) as OsvVuln);
      }),
    );
  }
  const out = new Map<string, Advisory[]>();
  components.forEach((c, i) => {
    const vulns = (batch.results[i]?.vulns ?? []).map((v) => details.get(v.id)!).filter((v) => !v.withdrawn);
    out.set(componentKey(c), dedupeAdvisories(vulns.map((v) => normalizeOsvVuln(v, c))));
  });
  return out;
}

export const componentKey = (c: Component) => `${c.ecosystem}:${c.name}@${c.version}`;
