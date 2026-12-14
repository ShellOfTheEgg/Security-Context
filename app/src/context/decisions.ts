// Prior decisions: Confluence pages and Jira issues that mention a component's advisories, found without AI.
import api, { route } from '@forge/api';
import type { Finding, InventoryComponent } from '../model';
import { PRIORITIES } from '../model';

export interface Candidate {
  ref: string; // stable id: confluence:<pageId> or jira:<issueKey>
  source: 'confluence' | 'jira';
  title: string;
  url: string | null;
  updated: string | null;
  status: string | null; // Jira status and resolution; null for pages
  excerpt: string;
}

export interface Terms {
  advisories: string[]; // CVE ids (or advisory ids without a CVE), most urgent first
  packageTerm: string | null; // null when too short to search without noise
}

const MAX_RESULTS = 5;
const EXCERPT = 600;

/** Up to 5 advisory ids, most urgent first, plus the package (Maven: the artifact) when 4+ characters. */
export function searchTerms(component: InventoryComponent, findings: Finding[]): Terms {
  const ids = [...findings]
    .sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || b.score - a.score)
    .map((f) => f.cveId ?? f.advisoryId);
  const name = component.name.slice(component.name.lastIndexOf(':') + 1);
  return { advisories: [...new Set(ids)].slice(0, 5), packageTerm: name.length >= 4 ? name : null };
}

// Phrase search, so CVE-2021-44228 is not split into separate words. Quotes and backslashes are escaped.
const phrase = (term: string) => `"\\"${term.replace(/[\\"]/g, '')}\\""`;
const anyOf = (t: Terms) => [...t.advisories, ...(t.packageTerm ? [t.packageTerm] : [])].map((x) => `text ~ ${phrase(x)}`).join(' OR ');

export const cql = (t: Terms) => `type = page AND (${anyOf(t)}) ORDER BY lastmodified DESC`;

/** Our own open issues are excluded (they are not decisions); resolved ones stay, they record a fix. */
export const jql = (t: Terms, excludeKey?: string | null) =>
  `(${anyOf(t)}) AND (labels is EMPTY OR NOT (labels = "security-context" AND statusCategory != Done))${excludeKey ? ` AND key != "${excludeKey.replace(/[^A-Z0-9-]/gi, '')}"` : ''} ORDER BY updated DESC`;

const clip = (s: string) => (s.length > EXCERPT ? `${s.slice(0, EXCERPT)}...` : s);

/**
 * The parts of a page (storage format) that mention a search term: the search excerpt is often the top of the page,
 * which on a decision log is usually about something else. Empty when nothing matches.
 */
export function relevantText(storage: string, t: Terms): string {
  const terms = [...t.advisories, ...(t.packageTerm ? [t.packageTerm] : [])].map((x) => x.toLowerCase());
  const blocks = storage
    .split(/<\/(?:p|h[1-6]|li|td|th|pre)>|<br\s*\/?>/i)
    .map((b) => b.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim())
    .filter((b) => b && terms.some((term) => b.toLowerCase().includes(term)));
  return clip(blocks.join(' ... '));
}

/** Replaces each page's search excerpt with the paragraphs that mention the terms (falls back to the excerpt). */
async function withRelevantText(candidates: Candidate[], t: Terms, as: As): Promise<Candidate[]> {
  return Promise.all(
    candidates.map(async (c) => {
      const res = await client(as)
        .requestConfluence(route`/wiki/api/v2/pages/${c.ref.slice('confluence:'.length)}?body-format=storage`)
        .catch(() => null);
      if (!res?.ok) return c;
      const body = (await res.json()) as { body?: { storage?: { value?: string } } };
      const text = relevantText(body.body?.storage?.value ?? '', t);
      return text ? { ...c, excerpt: text } : c;
    }),
  );
}

/** Plain text of an Atlassian Document Format node. */
export function adfText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const n = node as { text?: string; content?: unknown[]; type?: string };
  const inner = (n.text ?? '') + (n.content ?? []).map(adfText).join(n.type === 'doc' ? '\n' : ' ');
  return inner.replace(/\s+/g, ' ').trim();
}

type As = 'app' | 'user';
const client = (as: As) => (as === 'app' ? api.asApp() : api.asUser());

export async function searchConfluence(t: Terms, as: As): Promise<Candidate[]> {
  const res = await client(as).requestConfluence(route`/wiki/rest/api/search?cql=${cql(t)}&limit=${MAX_RESULTS}`);
  if (!res.ok) throw new Error(`Confluence search failed: HTTP ${res.status}`);
  const body = (await res.json()) as {
    results?: { content?: { id?: string; title?: string; _links?: { webui?: string } }; title?: string; excerpt?: string; lastModified?: string }[];
    _links?: { base?: string };
  };
  const found = (body.results ?? []).flatMap((r) =>
    r.content?.id
      ? [
          {
            ref: `confluence:${r.content.id}`,
            source: 'confluence' as const,
            title: r.content.title ?? r.title ?? 'Untitled page',
            url: body._links?.base && r.content._links?.webui ? `${body._links.base}${r.content._links.webui}` : null,
            updated: r.lastModified ?? null,
            status: null,
            excerpt: clip((r.excerpt ?? '').replace(/@@@(end)?hl@@@/g, '').replace(/\s+/g, ' ').trim()),
          },
        ]
      : [],
  );
  return withRelevantText(found, t, as);
}

export async function searchJira(t: Terms, as: As, excludeKey?: string | null): Promise<Candidate[]> {
  const res = await client(as).requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jql: jql(t, excludeKey), maxResults: MAX_RESULTS, fields: ['summary', 'status', 'resolution', 'updated', 'comment', 'description'] }),
  });
  if (!res.ok) throw new Error(`Jira search failed: HTTP ${res.status}`);
  const body = (await res.json()) as {
    issues?: {
      key: string;
      self?: string;
      fields?: {
        summary?: string;
        status?: { name?: string };
        resolution?: { name?: string } | null;
        updated?: string;
        description?: unknown;
        comment?: { comments?: { body?: unknown }[] };
      };
    }[];
  };
  return (body.issues ?? []).map((i) => {
    const f = i.fields ?? {};
    const lastComment = f.comment?.comments?.at(-1)?.body;
    // The latest comment usually holds the decision; fall back to the description.
    const text = lastComment ? `Latest comment: ${adfText(lastComment)}` : adfText(f.description);
    return {
      ref: `jira:${i.key}`,
      source: 'jira' as const,
      title: `${i.key}: ${f.summary ?? ''}`,
      url: i.self ? `${new URL(i.self).origin}/browse/${i.key}` : null,
      updated: f.updated ?? null,
      status: [f.status?.name, f.resolution?.name].filter(Boolean).join(', ') || null,
      excerpt: clip(text),
    };
  });
}

/** Both sources; one failing does not hide the other. Names of failed sources are pushed to `failed`. */
export async function findCandidates(t: Terms, as: As, excludeKey?: string | null, failed: string[] = []): Promise<Candidate[]> {
  const guard = (source: string, p: Promise<Candidate[]>) => p.catch((e) => (console.log(`${source} search failed: ${String(e)}`), failed.push(source), [] as Candidate[]));
  const [pages, issues] = await Promise.all([guard('Confluence', searchConfluence(t, as)), guard('Jira', searchJira(t, as, excludeKey))]);
  return [...pages, ...issues];
}
