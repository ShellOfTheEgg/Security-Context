// Confluence REST calls (as the app). The app is installed in Jira; these calls reach Confluence on the same site.
import api, { route } from '@forge/api';

export interface Space {
  id: string;
  key: string;
  name: string;
}

export type SpaceList = { available: true; spaces: Space[] } | { available: false; reason: string };

/** Global spaces the app can see, or why Confluence is not reachable (no Confluence on the site, missing install). */
export async function listSpaces(): Promise<SpaceList> {
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?status=current&limit=100`);
    console.log(`listSpaces: Confluence HTTP ${res.status}`);
    if (!res.ok) return { available: false, reason: `Confluence answered HTTP ${res.status}` };
    const body = (await res.json()) as { results?: (Space & { type?: string })[] };
    // Newer sites create collaboration or knowledge-base spaces, not only "global" ones; only personal spaces are left out.
    // shortcut: first 100 spaces only; add cursor paging if a site has more.
    return { available: true, spaces: (body.results ?? []).filter((sp) => sp.type !== 'personal').map(({ id, key, name }) => ({ id, key, name })) };
  } catch (e) {
    console.log(`listSpaces failed: ${String(e)}`);
    return { available: false, reason: String((e as Error).message ?? e) };
  }
}

export async function getSpace(id: string): Promise<Space | null> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces/${id}`);
  if (!res.ok) return null;
  const { key, name } = (await res.json()) as Space;
  return { id, key, name };
}

/**
 * Creates the page, or updates it when a page with this title already exists in the space
 * (Confluence titles are unique per space, so republishing in the same week updates that week's page).
 * Returns the page URL when Confluence reports it.
 */
export async function upsertPage(spaceId: string, title: string, storageBody: string): Promise<string | null> {
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
  const body = { representation: 'storage', value: storageBody };
  const found = await api.asApp().requestConfluence(route`/wiki/api/v2/pages?space-id=${spaceId}&title=${title}&status=current&limit=1`);
  if (!found.ok) throw new Error(`Looking up the digest page failed: HTTP ${found.status}`);
  const existing = ((await found.json()) as { results?: { id: string; version?: { number?: number } }[] }).results?.[0];
  const res = existing
    ? await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${existing.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ id: existing.id, status: 'current', title, body, version: { number: (existing.version?.number ?? 1) + 1, message: 'Updated by Security Context' } }),
      })
    : await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, { method: 'POST', headers, body: JSON.stringify({ spaceId, status: 'current', title, body }) });
  if (!res.ok) throw new Error(`Publishing the digest failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  const page = (await res.json()) as { _links?: { base?: string; webui?: string } };
  return page._links?.webui ? `${page._links.base ?? ''}${page._links.webui}` : null;
}
