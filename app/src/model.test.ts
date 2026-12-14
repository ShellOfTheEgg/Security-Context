import { describe, expect, it } from 'vitest';
import { componentId, DEFAULT_SETTINGS, effectiveSla, isAccepted, parseAcceptance, parseComponent, parseService, parseSla, ValidationError } from './model';

const TEAM = 'ari:cloud:identity::team/00000000-0000-4000-8000-000000000001';

describe('parseService', () => {
  const valid = { name: ' Checkout API ', jiraProjectKey: 'PLAT', teamAri: TEAM, teamName: 'Team Pulse', contactAccountId: 'test-account-1', exposure: 'public', criticality: 'high' };

  it('creates: trims text, assigns an id and revision 1', () => {
    const { service, expectedRevision } = parseService(valid);
    expect(service).toMatchObject({ name: 'Checkout API', jiraProjectKey: 'PLAT', teamAri: TEAM, exposure: 'public', revision: 1 });
    expect(service.id).toMatch(/^[\w-]+$/);
    expect(expectedRevision).toBeNull();
  });

  it('edits: keeps the id, expects the loaded revision and bumps it', () => {
    const { service, expectedRevision } = parseService({ ...valid, id: 'svc-1', revision: 3 });
    expect(service).toMatchObject({ id: 'svc-1', revision: 4 });
    expect(expectedRevision).toBe(3);
  });

  it('drops team name and contact when no team is set', () => {
    expect(parseService({ ...valid, teamAri: null }).service).toMatchObject({ teamAri: null, teamName: null, contactAccountId: null });
  });

  it.each([
    [{ ...valid, name: '' }, 'Name is required'],
    [{ ...valid, jiraProjectKey: 'plat' }, 'not a valid project key'],
    [{ ...valid, teamAri: 'ari:cloud:jira::site/123' }, 'teamAri is not valid'],
    [{ ...valid, exposure: 'everywhere' }, 'exposure must be one of'],
    [{ ...valid, contactAccountId: 'bad id with spaces' }, 'contactAccountId is not valid'],
    [{ ...valid, id: '../../etc' }, 'id is not valid'],
    [{ ...valid, id: 'svc-1' }, 'revision is required'],
    [{ ...valid, id: 'svc-1', revision: 0 }, 'revision is required'],
    ['not an object', 'Invalid request'],
  ])('rejects %j', (input, message) => {
    expect(() => parseService(input)).toThrow(ValidationError);
    expect(() => parseService(input)).toThrow(message);
  });
});

describe('parseComponent', () => {
  const services = new Set(['svc-1']);
  const valid = { name: 'lodash', ecosystem: 'npm', version: '4.17.15', serviceId: 'svc-1' };

  it('accepts a valid component and derives its id from service, ecosystem and name', () => {
    const c = parseComponent({ ...valid, id: 'ignored' }, services);
    expect(c).toMatchObject(valid);
    expect(c.id).toBe(componentId('svc-1', 'npm', 'lodash'));
  });

  it('gives the same package the same id regardless of version, and scoped names a safe key', () => {
    expect(parseComponent({ ...valid, version: '4.17.21' }, services).id).toBe(parseComponent(valid, services).id);
    expect(componentId('svc-1', 'npm', '@angular/core')).toMatch(/^[0-9a-f]{40}$/);
    expect(componentId('svc-1', 'npm', 'lodash')).not.toBe(componentId('svc-2', 'npm', 'lodash'));
  });

  it.each([
    [{ ...valid, ecosystem: 'apt' }, 'ecosystem must be one of'],
    [{ ...valid, version: '4.17 .15' }, 'must not contain spaces'],
    [{ ...valid, version: '^4.17.15' }, 'not a range'],
    [{ ...valid, version: '4.x' }, 'not a range'],
    [{ ...valid, version: 'latest' }, 'not a range'],
    [{ ...valid, version: '>=1.2' }, 'not a range'],
    [{ ...valid, serviceId: 'svc-2' }, 'does not match a service'],
    [{ ...valid, name: 'Lodash' }, 'npm package names are lowercase'],
    [{ ...valid, ecosystem: 'Maven', name: 'log4j-core' }, 'group:artifact'],
  ])('rejects %j', (input, message) => {
    expect(() => parseComponent(input, services)).toThrow(message);
  });
});

describe('package name rules', () => {
  const services = new Set(['svc-1']);
  const name = (ecosystem: string, n: string) => parseComponent({ name: n, ecosystem, version: '1.0.0', serviceId: 'svc-1' }, services).name;

  it('normalizes PyPI per PEP 503 and Packagist to lowercase, so spellings share one id', () => {
    expect(name('PyPI', 'Django')).toBe('django');
    expect(name('PyPI', 'Zope.Interface__x')).toBe('zope-interface-x');
    expect(name('Packagist', 'Laravel/Framework')).toBe('laravel/framework');
  });

  it('keeps names as typed where case is meaningful or ignored by OSV', () => {
    expect(name('Maven', 'org.apache.logging.log4j:log4j-core')).toBe('org.apache.logging.log4j:log4j-core');
    expect(name('NuGet', 'Newtonsoft.Json')).toBe('Newtonsoft.Json');
    expect(name('Go', 'github.com/gin-gonic/gin')).toBe('github.com/gin-gonic/gin');
  });
});

describe('parseSla and effectiveSla', () => {
  it('parses string inputs from the form and ignores empty overrides', () => {
    const parsed = parseSla({ defaultSla: { P1: '2', P2: '7', P3: '30', P4: '90' }, teamSla: { [TEAM]: { P1: '1', P2: '' } } });
    expect(parsed.defaultSla).toEqual({ P1: 2, P2: 7, P3: 30, P4: 90 });
    expect(parsed.teamSla).toEqual({ [TEAM]: { P1: 1 } });
  });

  it.each([
    [{ defaultSla: { P1: '0', P2: '7', P3: '30', P4: '90' } }, 'between 1 and 365'],
    [{ defaultSla: { P1: '2.5', P2: '7', P3: '30', P4: '90' } }, 'whole number'],
    [{ defaultSla: { P1: '2', P2: '7', P3: '30' } }, 'Default P4'],
    [{ defaultSla: { P1: '2', P2: '7', P3: '30', P4: '90' }, teamSla: { 'not-a-team': {} } }, 'invalid team'],
  ])('rejects %j', (input, message) => {
    expect(() => parseSla(input)).toThrow(message);
  });

  it('applies team overrides on top of defaults', () => {
    const settings = { ...DEFAULT_SETTINGS, teamSla: { [TEAM]: { P1: 1 } } };
    expect(effectiveSla(settings, TEAM)).toEqual({ P1: 1, P2: 7, P3: 30, P4: 90 });
    expect(effectiveSla(settings, null)).toEqual({ P1: 2, P2: 7, P3: 30, P4: 90 });
  });
});

describe('parseAcceptance and isAccepted', () => {
  const today = '2026-12-11';
  it('accepts a reason and a date from tomorrow up to 90 days out', () => {
    expect(parseAcceptance({ reason: '  Disabled by configuration  ', until: '2026-12-12' }, today)).toEqual({ reason: 'Disabled by configuration', until: '2026-12-12' });
    expect(parseAcceptance({ reason: 'Disabled by configuration', until: '2027-03-11' }, today).until).toBe('2027-03-11');
  });
  it.each([
    [{ reason: 'short', until: '2026-12-20' }, 'at least 10 characters'],
    [{ reason: 'Disabled by configuration', until: '2026-12-11' }, 'between tomorrow'],
    [{ reason: 'Disabled by configuration', until: '2027-03-12' }, 'between tomorrow'],
    [{ reason: 'Disabled by configuration', until: '12/20/2026' }, 'must be a date'],
  ])('rejects %j', (input, message) => {
    expect(() => parseAcceptance(input, today)).toThrow(message);
  });
  it('holds through its last day', () => {
    const a = { acceptance: { by: 'u', reason: 'r', until: '2026-12-11', at: '' } };
    expect(isAccepted(a, '2026-12-11')).toBe(true);
    expect(isAccepted(a, '2026-12-12')).toBe(false);
    expect(isAccepted({ acceptance: null }, '2026-12-11')).toBe(false);
  });
});
