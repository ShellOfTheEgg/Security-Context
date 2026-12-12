// Forge KVS persistence. Services and components are custom entities (one record each, indexed);
// settings is a single document; the audit log is append-only plain keys.
import { Filter, FilterConditions, ForgeKvsAPIError, kvs, WhereConditions } from '@forge/kvs';
import { randomUUID } from 'node:crypto';
import { AuditRecord, ConflictError, DEFAULT_SETTINGS, Finding, FindingStatus, InventoryComponent, Service, Settings } from './model';

const SERVICE = 'service';
const COMPONENT = 'component';
const FINDING = 'finding';
const MAX_TS = 9_999_999_999_999; // audit keys sort newest first: KVS lists keys in ascending order

// Conditional writes (FAIL_IF_EXISTS, transaction conditions) fail with an API error; anything else is rethrown.
const isConflict = (e: unknown) =>
  e instanceof ForgeKvsAPIError && [400, 409, 412].includes(e.responseDetails.status) && /CONDITION|EXIST|CONFLICT|PRECONDITION/i.test(e.code);

async function conditional(write: () => Promise<void>, message: string): Promise<void> {
  try {
    await write();
  } catch (e) {
    if (isConflict(e)) throw new ConflictError(message);
    throw e;
  }
}

async function all<T>(entity: string, index: string, partition?: unknown[]): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    let query = kvs.entity<T>(entity).query().index(index, partition ? { partition } : undefined).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany();
    out.push(...page.results.map((r) => r.value));
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

// ---- settings ----

export async function getSettings(): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...((await kvs.get<Settings>('settings')) ?? {}) };
}
export const saveSettings = (settings: Settings) => kvs.set('settings', settings);

// ---- services ----

// Entity attributes cannot hold null, so optional fields are omitted when empty and restored on read.
type StoredService = Omit<Service, 'teamAri' | 'teamName' | 'contactAccountId'> & Partial<Pick<Service, 'teamAri' | 'teamName' | 'contactAccountId'>>;
const toStored = (s: Service): StoredService => Object.fromEntries(Object.entries(s).filter(([, v]) => v !== null)) as StoredService;
const fromStored = (s: StoredService): Service => ({ ...s, teamAri: s.teamAri ?? null, teamName: s.teamName ?? null, contactAccountId: s.contactAccountId ?? null });

export const listServices = async () => (await all<StoredService>(SERVICE, 'by-name')).map(fromStored);
export async function getService(id: string): Promise<Service | undefined> {
  const stored = await kvs.entity<StoredService>(SERVICE).get(id);
  return stored && fromStored(stored);
}

export function createService(service: Service): Promise<void> {
  return conditional(() => kvs.entity<StoredService>(SERVICE).set(service.id, toStored(service), { keyPolicy: 'FAIL_IF_EXISTS' }), 'This service already exists. Reload the page.');
}

/** Saves only if the stored record is still at expectedRevision (optimistic concurrency). */
export function updateService(service: Service, expectedRevision: number): Promise<void> {
  return conditional(
    () =>
      kvs
        .transact()
        .set(service.id, toStored(service), { entityName: SERVICE, conditions: new Filter<StoredService>().and('revision', FilterConditions.equalTo(expectedRevision)) })
        .execute(),
    'Someone else changed this service since you opened it. Reload the page and try again.',
  );
}

export function deleteService(id: string, expectedRevision: number): Promise<void> {
  return conditional(
    () =>
      kvs
        .transact()
        .delete(id, { entityName: SERVICE, conditions: new Filter<StoredService>().and('revision', FilterConditions.equalTo(expectedRevision)) })
        .execute(),
    'Someone else changed this service since you opened it. Reload the page and try again.',
  );
}

// ---- components ----

export const listComponents = () => all<InventoryComponent>(COMPONENT, 'by-name');
export const componentsOfService = (serviceId: string) => all<InventoryComponent>(COMPONENT, 'by-service', [serviceId]);
export const getComponent = (id: string) => kvs.entity<InventoryComponent>(COMPONENT).get(id);

export function createComponent(component: InventoryComponent): Promise<void> {
  return conditional(
    () => kvs.entity<InventoryComponent>(COMPONENT).set(component.id, component, { keyPolicy: 'FAIL_IF_EXISTS' }),
    `${component.name} is already listed for this service. Remove it first to change its version.`,
  );
}
export const deleteComponent = (id: string) => kvs.entity<InventoryComponent>(COMPONENT).delete(id);

// ---- findings (written only by the scan job) ----

const FINDING_NULLABLE = ['cveId', 'cvss', 'epss', 'fixedVersion', 'resolvedAt', 'issueKey', 'acceptance', 'slaFrom'] as const;
const withoutNulls = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null)) as T;
const restoreFinding = (f: Finding): Finding => ({ ...Object.fromEntries(FINDING_NULLABLE.map((k) => [k, null])), ...f });

export const findingsByStatus = async (status: FindingStatus) => (await all<Finding>(FINDING, 'by-status', [status])).map(restoreFinding);
export const findingsOfService = async (serviceId: string) => (await all<Finding>(FINDING, 'by-service', [serviceId])).map(restoreFinding);

// shortcut: no revision check, the scan job is the only writer today; add one when issue creation starts updating findings.
export async function saveFindings(findings: Finding[]): Promise<void> {
  for (let i = 0; i < findings.length; i += 10) {
    await Promise.all(findings.slice(i, i + 10).map((f) => kvs.entity<Finding>(FINDING).set(f.id, withoutNulls(f))));
  }
}

// ---- prior decisions, one record per component (written by the scan, read by Rovo) ----

export const saveDecisions = (componentId: string, record: unknown) => kvs.set(`decisions:${componentId}`, record);
export const getDecisions = <T>(componentId: string) => kvs.get<T>(`decisions:${componentId}`);

// ---- scan lock: one scan at a time, or a manual and a daily scan could raise the same issue twice ----

const SCAN_LOCK = 'scan-lock';
/** False when another scan holds the lock. It expires on its own after 16 minutes, past the 15-minute function limit. */
export async function acquireScanLock(actor: string): Promise<boolean> {
  try {
    await kvs.set(SCAN_LOCK, { actor, at: new Date().toISOString() }, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: 16, unit: 'MINUTES' } });
    return true;
  } catch (e) {
    if (isConflict(e)) return false;
    throw e;
  }
}
export const releaseScanLock = () => kvs.delete(SCAN_LOCK);

// ---- audit ----

export async function audit(record: Omit<AuditRecord, 'at'>): Promise<void> {
  const now = Date.now();
  const key = `audit:${String(MAX_TS - now).padStart(13, '0')}:${randomUUID()}`;
  await kvs.set(key, { ...record, at: new Date(now).toISOString() });
}

/** Every audit entry with its key. shortcut: reads the whole log in one go; page in batches if it grows past tens of thousands. */
export async function allAudit(): Promise<{ key: string; value: AuditRecord }[]> {
  const out: { key: string; value: AuditRecord }[] = [];
  let cursor: string | undefined;
  do {
    let query = kvs.query().where('key', WhereConditions.beginsWith('audit:')).limit(100);
    if (cursor) query = query.cursor(cursor);
    const page = await query.getMany<AuditRecord>();
    out.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

export const replaceAudit = (key: string, record: AuditRecord) => kvs.set(key, record);

export async function listAudit(limit = 50, cursor?: string): Promise<{ records: AuditRecord[]; cursor?: string }> {
  let query = kvs.query().where('key', WhereConditions.beginsWith('audit:')).limit(limit);
  if (cursor) query = query.cursor(cursor);
  const page = await query.getMany<AuditRecord>();
  return { records: page.results.map((r) => r.value), cursor: page.nextCursor };
}
