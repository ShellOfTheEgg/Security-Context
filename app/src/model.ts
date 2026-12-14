// Stored data shapes and validation of anything that arrives from the admin page (a trust boundary).
import { createHash, randomUUID } from 'node:crypto';
import type { Criticality, Exposure, Priority } from './triage/triage';

export const ECOSYSTEMS = ['npm', 'PyPI', 'Maven', 'NuGet', 'Go', 'RubyGems', 'crates.io', 'Packagist'] as const;
export const EXPOSURES: Exposure[] = ['public', 'external', 'internal'];
export const CRITICALITIES: Criticality[] = ['critical', 'high', 'medium', 'low'];
export const PRIORITIES: Priority[] = ['P1', 'P2', 'P3', 'P4'];

export type Sla = Record<Priority, number>; // days to resolve, per priority

export interface Service {
  id: string;
  name: string;
  jiraProjectKey: string; // issues are raised here; also the Teamwork Graph space used for team suggestions
  teamAri: string | null;
  teamName: string | null;
  contactAccountId: string | null; // optional primary contact, picked from the team's members
  exposure: Exposure;
  criticality: Criticality;
  revision: number; // bumped on every save; a save based on an older revision is rejected
}

export interface InventoryComponent {
  id: string; // derived from (serviceId, ecosystem, name), so the same package cannot be listed twice per service
  name: string;
  ecosystem: (typeof ECOSYSTEMS)[number];
  version: string;
  serviceId: string;
}

export interface Settings {
  graphAccountId: string | null; // background Teamwork Graph reads run as this user
  defaultSla: Sla;
  teamSla: Record<string, Partial<Sla>>; // per-team overrides, keyed by team ARI
  digestSpace: { id: string; key: string; name: string } | null; // Confluence space for the weekly digest
}

export interface AuditRecord {
  at: string; // ISO timestamp
  actor: string; // Atlassian account ID, 'system' for scheduled jobs, or CLOSED_ACCOUNT
  action: string;
  subject: string;
  detail: string;
  contact?: string; // account ID of a service's primary contact (shown by name in the UI, never stored as a name)
}

/** Stands in for the account ID of someone whose Atlassian account was closed (see privacy.ts). */
export const CLOSED_ACCOUNT = 'closed-account';

export const DEFAULT_SLA: Sla = { P1: 2, P2: 7, P3: 30, P4: 90 };
export const DEFAULT_SETTINGS: Settings = { graphAccountId: null, defaultSla: DEFAULT_SLA, teamSla: {}, digestSpace: null };

export class ValidationError extends Error {}
export class ConflictError extends ValidationError {}

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,9}$/;
const TEAM_ARI = /^ari:cloud:identity::team\/[\w-]{1,64}$/;
const ACCOUNT_ID = /^[\w:-]{1,128}$/;
const ID = /^[\w-]{1,64}$/;

type Input = Record<string, unknown>;

// Names shown on screen, so validation messages match the form.
const LABELS: Record<string, string> = { name: 'Name', jiraProjectKey: 'Jira project', teamName: 'Team', serviceId: 'Service', version: 'Version', reason: 'Reason' };
const label = (field: string) => LABELS[field] ?? field;

function text(input: Input, field: string, max = 200): string {
  const value = input[field];
  if (typeof value !== 'string' || !value.trim()) throw new ValidationError(`${label(field)} is required`);
  if (value.trim().length > max) throw new ValidationError(`${label(field)} must be at most ${max} characters`);
  return value.trim();
}

function optional(input: Input, field: string, pattern: RegExp): string | null {
  const value = input[field];
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !pattern.test(value)) throw new ValidationError(`${field} is not valid`);
  return value;
}

function oneOf<T extends string>(input: Input, field: string, allowed: readonly T[]): T {
  const value = input[field];
  if (!allowed.includes(value as T)) throw new ValidationError(`${field} must be one of ${allowed.join(', ')}`);
  return value as T;
}

function revision(input: Input): number {
  const value = input.revision;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) throw new ValidationError('revision is required when editing');
  return value;
}

function slaDays(value: unknown, field: string): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 365) {
    throw new ValidationError(`${field} must be a whole number of days between 1 and 365`);
  }
  return n;
}

function asInput(value: unknown): Input {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Invalid request');
  return value as Input;
}

/** A new service gets a fresh id; an edit must send the id and the revision it was loaded with. */
export function parseService(raw: unknown): { service: Service; expectedRevision: number | null } {
  const input = asInput(raw);
  const existingId = optional(input, 'id', ID);
  const expectedRevision = existingId ? revision(input) : null;
  const jiraProjectKey = text(input, 'jiraProjectKey', 10);
  if (!PROJECT_KEY.test(jiraProjectKey)) throw new ValidationError('Jira project is not a valid project key');
  const teamAri = optional(input, 'teamAri', TEAM_ARI);
  const service: Service = {
    id: existingId ?? randomUUID(),
    name: text(input, 'name', 100),
    jiraProjectKey,
    teamAri,
    teamName: teamAri ? text(input, 'teamName', 200) : null,
    contactAccountId: teamAri ? optional(input, 'contactAccountId', ACCOUNT_ID) : null,
    exposure: oneOf(input, 'exposure', EXPOSURES),
    criticality: oneOf(input, 'criticality', CRITICALITIES),
    revision: (expectedRevision ?? 0) + 1,
  };
  return { service, expectedRevision };
}

export function parseComponent(raw: unknown, serviceIds: Set<string>): InventoryComponent {
  const input = asInput(raw);
  const version = text(input, 'version', 100);
  if (/\s/.test(version)) throw new ValidationError('Version must not contain spaces');
  // OSV matches exact versions only; a range would silently find nothing.
  if (/[\^~<>=*|,]|^latest$|(^|\.)x(\.|$)/i.test(version)) throw new ValidationError('Version must be the exact installed version (for example 4.17.15), not a range or "latest"');
  const serviceId = text(input, 'serviceId', 64);
  if (!serviceIds.has(serviceId)) throw new ValidationError('Service does not match a service');
  const ecosystem = oneOf(input, 'ecosystem', ECOSYSTEMS);
  const name = packageName(ecosystem, text(input, 'name', 214));
  return { id: componentId(serviceId, ecosystem, name), name, ecosystem, version, serviceId };
}

/** Parses the editable part of settings; graphAccountId is set by the backend, never by the client. */
export function parseSla(raw: unknown): Pick<Settings, 'defaultSla' | 'teamSla'> {
  const input = asInput(raw);
  const defaults = asInput(input.defaultSla);
  const defaultSla = Object.fromEntries(PRIORITIES.map((p) => [p, slaDays(defaults[p], `Default ${p}`)])) as Sla;
  const teamSla: Record<string, Partial<Sla>> = {};
  for (const [ari, overrides] of Object.entries(asInput(input.teamSla ?? {}))) {
    if (!TEAM_ARI.test(ari)) throw new ValidationError('teamSla has an invalid team');
    const o = asInput(overrides);
    const parsed: Partial<Sla> = {};
    for (const p of PRIORITIES) {
      if (o[p] !== undefined && o[p] !== null && o[p] !== '') parsed[p] = slaDays(o[p], `Team ${p}`);
    }
    if (Object.keys(parsed).length) teamSla[ari] = parsed;
  }
  return { defaultSla, teamSla };
}

export function effectiveSla(settings: Settings, teamAri: string | null): Sla {
  return { ...settings.defaultSla, ...(teamAri ? settings.teamSla[teamAri] : undefined) };
}

// Package names can contain characters KVS keys do not allow (@scope/pkg), so the key is a hash.
// OSV matches npm, Maven and Packagist names case-sensitively, so a wrong spelling silently finds nothing.
function packageName(ecosystem: (typeof ECOSYSTEMS)[number], name: string): string {
  switch (ecosystem) {
    case 'npm':
      // shortcut: a few legacy npm packages have capitals (e.g. JSONStream); allow them if someone needs one.
      if (/[A-Z]/.test(name)) throw new ValidationError('npm package names are lowercase, e.g. lodash');
      return name;
    case 'Packagist':
      return name.toLowerCase(); // Composer names are lowercase by spec
    case 'PyPI':
      return name.toLowerCase().replace(/[-_.]+/g, '-'); // PEP 503 normalized form, as OSV stores it
    case 'Maven':
      if (!/^[^:\s]+:[^:\s]+$/.test(name)) throw new ValidationError('Maven packages are group:artifact, e.g. org.apache.logging.log4j:log4j-core');
      return name;
    default:
      return name;
  }
}

export function componentId(serviceId: string, ecosystem: string, name: string): string {
  return createHash('sha256').update(`${serviceId}\n${ecosystem}\n${name}`).digest('hex').slice(0, 40);
}

export type FindingStatus = 'open' | 'resolved';

export interface Acceptance {
  by: string; // account ID of the person who accepted
  reason: string;
  until: string; // YYYY-MM-DD, last day the acceptance holds
  at: string; // ISO timestamp
}

export const MAX_ACCEPTANCE_DAYS = 90;

/** Validates an acceptance request (a trust boundary: admin page and Rovo). */
export function parseAcceptance(raw: unknown, today: string): Pick<Acceptance, 'reason' | 'until'> {
  const input = asInput(raw);
  const reason = text(input, 'reason', 500);
  if (reason.length < 10) throw new ValidationError('Give a reason of at least 10 characters, so others understand the decision');
  const until = input.until;
  if (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until))) throw new ValidationError('until must be a date (YYYY-MM-DD)');
  const days = (Date.parse(until) - Date.parse(today)) / 86_400_000;
  if (days < 1 || days > MAX_ACCEPTANCE_DAYS) throw new ValidationError(`An acceptance must end between tomorrow and ${MAX_ACCEPTANCE_DAYS} days from today`);
  return { reason, until };
}

/** Accepted and not yet past its last day. */
export const isAccepted = (f: Pick<Finding, 'acceptance'>, today: string) => f.acceptance !== null && f.acceptance.until >= today;

/** One advisory affecting one inventory component, as of the latest scan. */
export interface Finding {
  id: string; // derived from (componentId, advisoryId)
  componentId: string;
  serviceId: string;
  packageRef: string; // ecosystem:name@version, for display and audit
  advisoryId: string;
  cveId: string | null;
  summary: string;
  cvss: number | null;
  cvssSource: 'vector' | 'label' | 'none';
  epss: number | null;
  kev: boolean;
  fixedVersion: string | null;
  priority: Priority;
  score: number;
  action: 'raise' | 'record';
  reasons: string[];
  status: FindingStatus;
  firstSeen: string;
  lastSeen: string;
  resolvedAt: string | null;
  issueKey: string | null; // set once a Jira issue is raised
  acceptance: Acceptance | null; // an active risk acceptance; removed by the scan when it expires
  slaFrom: string | null; // when set (after an acceptance expired), the SLA clock starts here instead of firstSeen
}

export const findingId = (componentId: string, advisoryId: string) =>
  createHash('sha256').update(`${componentId}\n${advisoryId}`).digest('hex').slice(0, 40);
