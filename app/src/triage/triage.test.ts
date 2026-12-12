import { describe, expect, it } from 'vitest';
import { cvss3BaseScore } from './cvss';
import { triage, TriageInput } from './triage';

describe('cvss3BaseScore', () => {
  it.each([
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H', 10.0], // Log4Shell
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H', 8.1],
    ['CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:H/A:H', 7.8],
    ['CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:H/A:H', 7.4], // lodash CVE-2020-8203
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N', 6.1], // reflected XSS
    ['CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N', 5.4], // stored XSS
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:L', 5.3],
    ['CVSS:3.0/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H', 9.8],
    ['CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:N', 0],
  ])('%s -> %s', (vector, expected) => {
    expect(cvss3BaseScore(vector)).toBe(expected);
  });

  it.each([
    'CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N/VC:H/VI:H/VA:H/SC:N/SI:N/SA:N',
    'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H', // missing A
    'CVSS:3.1/AV:X/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H',
    'not a vector',
  ])('rejects %s', (vector) => {
    expect(cvss3BaseScore(vector)).toBeNull();
  });
});

describe('triage', () => {
  const base: TriageInput = { cvss: 5, epss: null, kev: false, exposure: 'public', criticality: 'medium' };

  it('KEV always wins', () => {
    const r = triage({ ...base, cvss: 5.3, kev: true, exposure: 'internal', criticality: 'low' });
    expect(r.priority).toBe('P1');
    expect(r.action).toBe('raise');
    expect(r.reasons.join(' ')).toContain('CISA KEV');
  });

  it('weights exposure and criticality', () => {
    expect(triage({ ...base, cvss: 10, criticality: 'critical' }).priority).toBe('P1');
    const lodash = triage({ ...base, cvss: 7.4, criticality: 'high' });
    expect(lodash).toMatchObject({ priority: 'P2', score: 6.7 });
    expect(triage({ ...base, cvss: 9.8, exposure: 'internal', criticality: 'low' }).priority).toBe('P3');
  });

  it('high EPSS raises one level but never past P1', () => {
    expect(triage({ ...base, cvss: 5.3 }).priority).toBe('P3');
    expect(triage({ ...base, cvss: 5.3, epss: 0.2 }).priority).toBe('P2');
    expect(triage({ ...base, cvss: 10, criticality: 'critical', epss: 0.9 }).priority).toBe('P1');
  });

  it('records low priority without exploitation signal, raises otherwise', () => {
    const quiet = { ...base, cvss: 3.1, exposure: 'internal', criticality: 'low' } as const;
    expect(triage({ ...quiet, epss: 0.001 })).toMatchObject({ priority: 'P4', action: 'record' });
    expect(triage({ ...quiet, epss: 0.05 })).toMatchObject({ priority: 'P4', action: 'raise' });
  });

  it('assumes a medium score when CVSS is missing and says so', () => {
    const r = triage({ ...base, cvss: null });
    expect(r.score).toBe(4);
    expect(r.reasons[0]).toContain('assumed 5.0');
  });
});
