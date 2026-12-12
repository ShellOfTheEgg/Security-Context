import { describe, expect, it } from 'vitest';
import { upgradePlan } from './upgrade';

describe('upgradePlan', () => {
  it('targets the highest fix, compared as versions not text', () => {
    expect(upgradePlan('4.17.15', ['4.17.19', '4.17.21', '4.17.16'])).toEqual({ target: '4.17.21', kind: 'compatible', unfixed: 0 });
    expect(upgradePlan('9.0.0', ['9.10.0', '9.9.0']).target).toBe('9.10.0');
  });

  it('flags major upgrades, treating 0.x minors as breaking', () => {
    expect(upgradePlan('2.14.1', ['3.0.0']).kind).toBe('major');
    expect(upgradePlan('0.21.1', ['0.21.4']).kind).toBe('compatible');
    expect(upgradePlan('0.21.1', ['0.22.0']).kind).toBe('major');
    expect(upgradePlan('v1.6.0', ['v1.9.1']).kind).toBe('compatible');
  });

  it('counts advisories without a fix', () => {
    expect(upgradePlan('1.0.0', [null, '1.0.5'])).toEqual({ target: '1.0.5', kind: 'compatible', unfixed: 1 });
    expect(upgradePlan('1.0.0', [null])).toEqual({ target: null, kind: 'none', unfixed: 1 });
  });
});
