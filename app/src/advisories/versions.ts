// Generic version ordering for npm, PyPI and Maven style versions: numeric segments compare
// numerically, a pre-release suffix (1.0.0-rc1, 1.0.0rc1, 1.0.0.Beta1) sorts before the release.
// shortcut: not a full per-ecosystem implementation (no PEP 440 epochs, Maven qualifier order); upgrade if fixed-version picks look wrong for an ecosystem.

const PRE_RELEASE = /^(alpha|a|beta|b|rc|cr|pre|preview|m|milestone|snapshot|dev)/i;

function split(version: string): (number | string)[] {
  return version
    .trim()
    .replace(/^v/i, '')
    .split(/[.\-+_]|(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)/i)
    .filter(Boolean)
    .map((p) => (/^\d+$/.test(p) ? Number(p) : p.toLowerCase()));
}

export function compareVersions(a: string, b: string): number {
  const pa = split(a);
  const pb = split(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    // A missing segment ranks above a pre-release tag (1.0 > 1.0-rc1) and below a number (1.0 < 1.0.1).
    if (x === undefined) return typeof y === 'string' && PRE_RELEASE.test(y) ? 1 : -1;
    if (y === undefined) return typeof x === 'string' && PRE_RELEASE.test(x) ? -1 : 1;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'number') return 1; // 1.0.1 > 1.0.rc1
    if (typeof y === 'number') return -1;
    return x < y ? -1 : 1;
  }
  return 0;
}
