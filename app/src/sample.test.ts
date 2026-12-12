import { describe, expect, it } from 'vitest';
import { parseComponent, parseService } from './model';
import { SAMPLE_PAGE_BODY, SAMPLE_SERVICES } from './sample';

describe('sample data', () => {
  it('passes the same validation as admin input, with names already in canonical form', () => {
    for (const s of SAMPLE_SERVICES) {
      const { service } = parseService({ name: s.name, jiraProjectKey: 'DEMO', teamAri: null, teamName: null, contactAccountId: null, exposure: s.exposure, criticality: s.criticality });
      for (const c of s.components) expect(parseComponent({ ...c, serviceId: service.id }, new Set([service.id])).name).toBe(c.name);
    }
  });

  it('labels the decision page as sample content and mentions the advisories it decides on', () => {
    expect(SAMPLE_PAGE_BODY).toContain('Sample content created by the Security Context app');
    expect(SAMPLE_PAGE_BODY).toContain('CVE-2021-44228');
    expect(SAMPLE_PAGE_BODY).toContain('CVE-2020-8203');
  });
});
