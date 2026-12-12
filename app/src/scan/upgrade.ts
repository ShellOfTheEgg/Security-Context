// Which version to upgrade a component to so that its open advisories are fixed.
import { compareVersions } from '../advisories/versions';

export interface UpgradePlan {
  target: string | null; // null when no advisory has a published fix
  kind: 'compatible' | 'major' | 'none';
  unfixed: number; // advisories with no published fix
}

// shortcut: the highest per-advisory fix is assumed to fix them all; wrong only if an advisory affects that version again in a later range.
export function upgradePlan(installed: string, fixedVersions: (string | null)[]): UpgradePlan {
  const fixes = fixedVersions.filter((v): v is string => v !== null).sort(compareVersions);
  const target = fixes.at(-1) ?? null;
  return { target, kind: target === null ? 'none' : crossesMajor(installed, target) ? 'major' : 'compatible', unfixed: fixedVersions.length - fixes.length };
}

// Semver convention: in 0.x versions the minor number is the compatibility boundary.
function crossesMajor(from: string, to: string): boolean {
  const [a0, a1] = numbers(from);
  const [b0, b1] = numbers(to);
  return a0 !== b0 || (a0 === 0 && a1 !== b1);
}
const numbers = (v: string) => v.replace(/^v/i, '').split(/[.\-+]/).map((n) => parseInt(n, 10) || 0);
