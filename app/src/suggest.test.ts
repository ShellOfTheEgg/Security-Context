import { describe, expect, it } from 'vitest';
import { suggestProfile } from './suggest';

describe('suggestProfile', () => {
  it('suggests external exposure for web frameworks and high criticality for sensitive libraries', () => {
    const s = suggestProfile({ exposure: 'internal', criticality: 'medium' }, ['express', 'lodash', 'stripe', 'jsonwebtoken']);
    expect(s).toMatchObject({ exposure: 'external', criticality: 'high' });
    expect(s?.reasons.join(' ')).toContain('stripe (payments)');
    expect(s?.reasons.join(' ')).toContain('jsonwebtoken (authentication)');
  });

  it('matches Maven artifacts, prefixes and is case-insensitive', () => {
    expect(suggestProfile({ exposure: 'internal', criticality: 'low' }, ['org.springframework.boot:spring-boot-starter-web'])?.exposure).toBe('external');
    expect(suggestProfile({ exposure: 'public', criticality: 'low' }, ['org.springframework.security:spring-security-core'])?.criticality).toBe('high');
    expect(suggestProfile({ exposure: 'internal', criticality: 'low' }, ['Microsoft.AspNetCore.Authentication.JwtBearer'])).toMatchObject({ exposure: 'external', criticality: 'high' });
  });

  it('never suggests lowering a setting, and stays quiet with nothing to say', () => {
    expect(suggestProfile({ exposure: 'public', criticality: 'critical' }, ['express', 'stripe'])).toBeNull();
    expect(suggestProfile({ exposure: 'internal', criticality: 'medium' }, ['lodash', 'expressive'])).toBeNull();
  });
});
