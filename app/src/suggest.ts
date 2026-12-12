// Hints for a service's exposure and criticality from the packages it uses. Shown to the admin, never applied silently.
// Pure and free of server imports, so the admin page can use it directly.
import type { Criticality, Exposure } from './triage/triage';

// A trailing * matches as a prefix. Maven entries match the artifact part of group:artifact.
const WEB = [
  'express', 'fastify', 'koa', '@nestjs/core', 'next', '@hapi/hapi', 'django', 'flask', 'fastapi', 'starlette', 'tornado', 'aiohttp',
  'rails', 'actionpack', 'sinatra', 'spring-boot-starter-web', 'spring-webmvc', 'spring-webflux', 'laravel/framework', 'symfony/http-kernel',
  'slim/slim', 'github.com/gin-gonic/gin', 'github.com/labstack/echo*', 'github.com/gofiber/fiber*', 'microsoft.aspnetcore.*', 'actix-web', 'axum', 'rocket', 'warp',
];
const SENSITIVE: [string, string][] = [
  ...['stripe', 'stripe-java', 'stripe/stripe-php', 'stripe.net', 'braintree', 'paypal*', '@paypal/*', 'adyen*'].map((p): [string, string] => [p, 'payments']),
  ...[
    'jsonwebtoken', 'jose', 'passport*', 'bcrypt', 'bcryptjs', 'argon2*', 'pyjwt', 'python-jose', 'authlib', 'oauthlib', 'django-allauth', 'devise', 'omniauth*',
    'spring-security-*', 'jjwt*', 'system.identitymodel.tokens.jwt', 'microsoft.aspnetcore.authentication*', 'github.com/golang-jwt/jwt*', 'firebase/php-jwt', 'tymon/jwt-auth',
  ].map((p): [string, string] => [p, 'authentication']),
  ...['cryptography', 'pycryptodome', 'node-forge', 'crypto-js', 'bcprov-*', 'ring', 'openssl'].map((p): [string, string] => [p, 'cryptography']),
];

const matches = (pattern: string, name: string) => (pattern.endsWith('*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern);
const hit = (pattern: string, name: string) => {
  const n = name.toLowerCase();
  return matches(pattern, n) || (n.includes(':') && matches(pattern, n.slice(n.lastIndexOf(':') + 1)));
};

export interface Suggestion {
  exposure?: Exposure;
  criticality?: Criticality;
  reasons: string[];
}

/** Returns a suggestion only when it would raise the current setting. */
export function suggestProfile(current: { exposure: Exposure; criticality: Criticality }, packageNames: string[]): Suggestion | null {
  const web = packageNames.filter((n) => WEB.some((p) => hit(p, n)));
  const sensitive = packageNames.flatMap((n) => SENSITIVE.filter(([p]) => hit(p, n)).slice(0, 1).map(([, kind]) => `${n} (${kind})`));
  const out: Suggestion = { reasons: [] };
  if (web.length && current.exposure === 'internal') {
    out.exposure = 'external';
    out.reasons.push(`uses a web framework (${web.join(', ')}), so it likely serves requests from outside its network`);
  }
  if (sensitive.length && (current.criticality === 'medium' || current.criticality === 'low')) {
    out.criticality = 'high';
    out.reasons.push(`handles sensitive operations: ${sensitive.join(', ')}`);
  }
  return out.reasons.length ? out : null;
}
