import { describe, expect, it } from 'vitest';
import { Advisory, dedupeAdvisories, normalizeOsvVuln, OsvVuln } from './osv';
import { compareVersions } from './versions';

describe('compareVersions', () => {
  it.each([
    ['4.17.19', '4.17.15', 1],
    ['1.10.0', '1.9.0', 1], // numeric, not string, ordering
    ['1.0.0', '1.0.0', 0],
    ['v2.0.0', '2.0.0', 0],
    ['1.0.0', '1.0.0-rc1', 1],
    ['1.0.0rc1', '1.0.0', -1], // PyPI style
    ['2.17.1', '2.17.0', 1],
    ['1.0.0-SNAPSHOT', '1.0.0', -1], // Maven
    ['1.0.0.dev1', '1.0.0', -1],
    ['1.0.1', '1.0', 1],
    ['1.0.0-beta.2', '1.0.0-beta.10', -1],
    ['v1.6.0', 'v1.10.0', -1], // Go
    ['2.15.0', '2.14.1', 1], // Maven
    ['3.2rc1', '3.2', -1], // PyPI
    ['6.0.0.rc1', '6.0.0', -1], // RubyGems
  ])('%s vs %s -> %s', (a, b, expected) => {
    expect(Math.sign(compareVersions(a, b))).toBe(expected);
  });
});

describe('normalizeOsvVuln', () => {
  const lodash = { name: 'lodash', ecosystem: 'npm', version: '4.17.15' };
  const vuln: OsvVuln = {
    id: 'GHSA-p6mc-m468-83gw',
    aliases: ['CVE-2020-8203'],
    summary: 'Prototype Pollution in lodash',
    modified: '2024-01-01T00:00:00Z',
    severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H' }],
    database_specific: { severity: 'HIGH' },
    affected: [
      {
        package: { name: 'lodash', ecosystem: 'npm' },
        ranges: [
          { type: 'SEMVER', events: [{ introduced: '0' }, { fixed: '4.17.12' }] },
          { type: 'SEMVER', events: [{ introduced: '4.17.13' }, { fixed: '4.17.19' }] },
        ],
      },
      { package: { name: 'lodash-es', ecosystem: 'npm' }, ranges: [{ type: 'SEMVER', events: [{ fixed: '4.17.16' }] }] },
    ],
    references: [{ url: 'https://nvd.nist.gov/vuln/detail/CVE-2020-8203' }],
  };

  it('extracts CVE, score from the vector and the lowest fixed version above the installed one', () => {
    expect(normalizeOsvVuln(vuln, lodash)).toMatchObject({
      cveId: 'CVE-2020-8203',
      cvss: 7.4,
      cvssSource: 'vector',
      fixedVersion: '4.17.19',
      references: ['https://nvd.nist.gov/vuln/detail/CVE-2020-8203'],
    });
  });

  it('matches the advisory package name case-insensitively when picking the fixed version', () => {
    expect(normalizeOsvVuln(vuln, { ...lodash, name: 'LoDash' }).fixedVersion).toBe('4.17.19');
  });

  it('falls back to the severity label when only a CVSS 4.0 vector exists', () => {
    const v4only = { ...vuln, severity: [{ type: 'CVSS_V4', score: 'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N' }] };
    expect(normalizeOsvVuln(v4only, lodash)).toMatchObject({ cvss: 8, cvssSource: 'label', cvssVector: null });
  });

  it('reports no score and no fix when neither is published', () => {
    const bare: OsvVuln = { id: 'CVE-2099-0001', details: 'First line\nmore' };
    expect(normalizeOsvVuln(bare, lodash)).toMatchObject({
      cveId: 'CVE-2099-0001',
      summary: 'First line',
      cvss: null,
      cvssSource: 'none',
      fixedVersion: null,
    });
  });
});

describe('dedupeAdvisories', () => {
  const adv = (id: string, aliases: string[], cvssSource: Advisory['cvssSource'] = 'vector'): Advisory => ({
    id,
    cveId: aliases.find((a) => a.startsWith('CVE-')) ?? null,
    aliases,
    summary: id,
    cvss: 5,
    cvssSource,
    cvssVector: null,
    fixedVersion: null,
    references: [],
    modified: '',
  });

  it('keeps one record per CVE, preferring a vector score, then GHSA', () => {
    const out = dedupeAdvisories([
      adv('PYSEC-2022-1', ['CVE-2022-1', 'GHSA-aaaa']),
      adv('GHSA-aaaa', ['CVE-2022-1', 'PYSEC-2022-1']),
      adv('PYSEC-2022-2', ['CVE-2022-2']),
      adv('GHSA-bbbb', ['CVE-2022-2'], 'label'),
    ]);
    expect(out.map((a) => a.id).sort()).toEqual(['GHSA-aaaa', 'PYSEC-2022-2']);
  });

  it('keeps advisories that share nothing, including ones without a CVE', () => {
    expect(dedupeAdvisories([adv('GHSA-x', []), adv('GHSA-y', []), adv('GHSA-z', ['CVE-1'])])).toHaveLength(3);
  });
});
