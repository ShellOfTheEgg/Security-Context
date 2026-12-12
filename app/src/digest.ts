// Weekly digest (F4) with the week's decisions from the audit log (F3 export), as a Confluence page.
import { upsertPage } from './confluence';
import { load } from './index';
import { AuditRecord, CLOSED_ACCOUNT, Finding } from './model';
import { allOpen, Data, teamCounts } from './rovo/context';
import * as store from './store';

const DAY = 86_400_000;
// Audit actions that record a decision or a change someone should know about (scan bookkeeping is left out).
const DECISION_ACTIONS = new Set([
  'risk.accepted',
  'risk.revoked',
  'acceptance.expired',
  'issue.created',
  'issue.reassigned',
  'finding.reprioritized',
  'service.created',
  'service.updated',
  'service.deleted',
  'settings.updated',
]);

/** Monday (UTC) of the week containing `now`, as YYYY-MM-DD. */
export function weekStart(now: Date): string {
  const monday = new Date(now.getTime() - ((now.getUTCDay() + 6) % 7) * DAY);
  return monday.toISOString().slice(0, 10);
}

const esc = (s: string | number | null | undefined) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const table = (head: string[], rows: string[][]) =>
  `<table><tbody><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
// Confluence renders these: a live Jira issue (key and status) and a user mention.
const jiraIssue = (key: string | null) => (key ? `<ac:structured-macro ac:name="jira"><ac:parameter ac:name="key">${esc(key)}</ac:parameter></ac:structured-macro>` : '-');
const user = (accountId: string) =>
  accountId === 'system' ? 'System' : accountId === CLOSED_ACCOUNT ? 'Closed account' : `<ac:link><ri:user ri:account-id="${esc(accountId)}" /></ac:link>`;
const link = (href: string, text: string) => `<a href="${esc(href)}">${esc(text)}</a>`;
const status = (colour: string, title: string) =>
  `<ac:structured-macro ac:name="status"><ac:parameter ac:name="colour">${colour}</ac:parameter><ac:parameter ac:name="title">${esc(title)}</ac:parameter></ac:structured-macro>`;
const PRIORITY_COLOUR: Record<string, string> = { P1: 'Red', P2: 'Yellow', P3: 'Blue', P4: 'Grey' };
const MAX_ROWS = 50;

/** Pure: the page title and storage-format body. `resolved` are findings resolved in the last 7 days. */
export function renderDigest(d: Data, resolved: Finding[], audit: AuditRecord[], now: Date) {
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const items = allOpen(d);
  const active = items.filter((i) => !i.riskAccepted);
  const overdue = active.filter((i) => i.overdue);
  const accepted = items.filter((i) => i.riskAccepted);
  const issues = new Set(items.flatMap((i) => (i.jiraIssue ? [i.jiraIssue] : [])));
  const opened = d.open.filter((f) => f.firstSeen >= since);
  const decisions = audit.filter((a) => a.at >= since && DECISION_ACTIONS.has(a.action));
  const soon = new Date(now.getTime() + 14 * DAY).toISOString().slice(0, 10);
  const label = (i: { cve: string | null; advisory: string; url: string }) => link(i.url, i.cve ?? i.advisory);

  const teams = teamCounts(items);

  const parts = [
    `<p>${status(overdue.length ? 'Red' : 'Green', overdue.length ? `${overdue.length} overdue` : 'nothing overdue')} <strong>${active.length}</strong> open advisories across ${new Set(active.map((i) => i.service)).size} services, ${accepted.length} with an accepted risk, tracked in ${issues.size} Jira issues. Last scan: ${esc(d.open.map((f) => f.lastSeen).sort().at(-1)?.slice(0, 10) ?? 'none yet')}.</p>`,

    '<h2>Overdue</h2>',
    overdue.length
      ? table(
          ['Priority', 'Advisory', 'Package', 'Service', 'Team', 'Due', 'Issue'],
          overdue.slice(0, MAX_ROWS).map((i) => [status(PRIORITY_COLOUR[i.priority], i.priority), label(i), esc(i.package), esc(i.service), esc(i.owningTeam ?? '-'), esc(i.due), jiraIssue(i.jiraIssue)]),
        )
      : '<p>Nothing is past its SLA.</p>',

    '<h2>Open by team</h2>',
    teams.length
      ? table(
          ['Team', 'Open', 'P1', 'P2', 'P3', 'P4', 'Overdue', 'Risk accepted'],
          teams.map((t) => [esc(t.team), ...[t.open, t.P1, t.P2, t.P3, t.P4, t.overdue, t.accepted].map(String)]),
        )
      : '<p>No open findings.</p>',

    '<h2>This week</h2>',
    `<p>${opened.length} new and ${resolved.length} resolved advisories in the last 7 days.</p>`,
    resolved.length
      ? table(
          ['Resolved', 'Advisory', 'Package'],
          resolved.slice(0, MAX_ROWS).map((f) => [esc(f.resolvedAt?.slice(0, 10)), esc(f.cveId ?? f.advisoryId), esc(f.packageRef)]),
        )
      : '',

    '<h2>Risk acceptances</h2>',
    accepted.length
      ? table(
          ['Ends', 'Advisory', 'Package', 'Service', 'Reason'],
          [...accepted]
            .sort((a, b) => a.riskAccepted!.until.localeCompare(b.riskAccepted!.until))
            .map((i) => [`${esc(i.riskAccepted!.until)}${i.riskAccepted!.until <= soon ? ` ${status('Yellow', 'ends within 14 days')}` : ''}`, label(i), esc(i.package), esc(i.service), esc(i.riskAccepted!.reason)]),
        )
      : '<p>No active risk acceptances.</p>',

    '<h2>Decisions this week</h2>',
    decisions.length
      ? table(
          ['When', 'Who', 'What', 'Subject', 'Detail'],
          decisions.slice(0, 100).map((a) => [esc(a.at.slice(0, 16).replace('T', ' ')), user(a.actor), esc(a.action), esc(a.subject), `${esc(a.detail)}${a.contact ? ` ${user(a.contact)}` : ''}`]),
        )
      : '<p>No decisions recorded in the last 7 days.</p>',

    `<p><em>Published by Security Context on ${esc(now.toISOString().slice(0, 16).replace('T', ' '))} UTC. Advisories from OSV.dev, exploit probability from FIRST EPSS, known exploitation from the CISA KEV catalog. The full audit trail is in Jira settings &gt; Marketplace apps &gt; Security Context.</em></p>`,
  ];
  return { title: `Security digest: week of ${weekStart(now)}`, body: parts.join('') };
}

/** Audit records from the last 7 days (the log is listed newest first). */
async function recentAudit(now: Date): Promise<AuditRecord[]> {
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const out: AuditRecord[] = [];
  let cursor: string | undefined;
  do {
    const page = await store.listAudit(100, cursor);
    out.push(...page.records);
    cursor = page.records.at(-1) && page.records.at(-1)!.at >= since && out.length < 2000 ? page.cursor : undefined;
  } while (cursor);
  return out.filter((a) => a.at >= since);
}

/** Builds and publishes the digest; returns the page URL, or null when no space is configured. */
export async function publishDigest(actor: string): Promise<string | null> {
  const now = new Date();
  const d = await load();
  if (!d.settings.digestSpace) {
    await store.audit({ actor, action: 'digest.skipped', subject: 'Weekly digest', detail: 'No Confluence space is set in Settings' });
    return null;
  }
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const [resolved, audit] = await Promise.all([store.findingsByStatus('resolved'), recentAudit(now)]);
  const { title, body } = renderDigest(d, resolved.filter((f) => (f.resolvedAt ?? '') >= since), audit, now);
  const url = await upsertPage(d.settings.digestSpace.id, title, body);
  await store.audit({ actor, action: 'digest.published', subject: title, detail: `Confluence space ${d.settings.digestSpace.key}${url ? `: ${url}` : ''}` });
  return url;
}

/** Weekly scheduled trigger entry point. */
export async function weeklyDigest(): Promise<void> {
  try {
    await publishDigest('system');
  } catch (e) {
    console.error('Weekly digest failed', e);
    await store.audit({ actor: 'system', action: 'digest.failed', subject: 'Weekly digest', detail: String(e) }).catch(() => undefined);
    throw e;
  }
}
