// Teamwork Graph reads (curated queries). Raw Cypher is unavailable to new apps, and asApp() has no graph
// access, so every call runs as a user: the current one in UI resolvers, a stored account in background jobs.
import api from '@forge/api';

export interface Team {
  ari: string;
  name: string;
}
export interface Member {
  accountId: string;
  name: string;
}

interface Edges<T> {
  edges?: { node?: T }[];
}

// Operation names must look like `company_operation`; a bad name fails with HTTP 200 and an error body.
async function query<T>(as: string | undefined, operation: string, gql: string, variables: object): Promise<T> {
  const res = await (as ? api.asUser(as) : api.asUser()).requestTeamworkGraph(gql, variables, `secctx_${operation}`);
  const body = (await res.json()) as { data?: T; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length || !body.data) {
    throw new Error(`Teamwork Graph ${operation} failed: ${body.errors?.[0]?.message ?? `HTTP ${res.status}`}`);
  }
  return body.data;
}

const teamsOf = (conn: Edges<{ id?: string; displayName?: string }> | undefined): Team[] =>
  (conn?.edges ?? []).flatMap((e) => (e.node?.id && e.node.displayName ? [{ ari: e.node.id, name: e.node.displayName }] : []));

export async function teamsOfUser(accountId: string, as?: string): Promise<Team[]> {
  const data = await query<{ atlassianUserInTeams?: Edges<{ id: string; displayName: string }> }>(
    as,
    'UserTeams',
    'query secctx_UserTeams($userId: ID!) { atlassianUserInTeams(userId: $userId, first: 25) { edges { node { ... on AtlassianTeam { id displayName } } } } }',
    { userId: `ari:cloud:identity::user/${accountId}` },
  );
  return teamsOf(data.atlassianUserInTeams);
}

export async function teamsBySpace(cloudId: string, projectId: string, as?: string): Promise<Team[]> {
  const data = await query<{ atlassianTeamsBySpace?: Edges<{ id: string; displayName: string }> }>(
    as,
    'TeamsBySpace',
    'query secctx_TeamsBySpace($spaceAri: ID!) { atlassianTeamsBySpace(spaceAri: $spaceAri, first: 25) { edges { node { ... on AtlassianTeam { id displayName } } } } }',
    { spaceAri: `ari:cloud:jira:${cloudId}:project/${projectId}` },
  );
  return teamsOf(data.atlassianTeamsBySpace);
}

export async function teamMembers(teamAri: string, as?: string): Promise<Member[]> {
  const data = await query<{ atlassianTeamMembers?: Edges<{ id?: string; name?: string }> }>(
    as,
    'TeamMembers',
    'query secctx_TeamMembers($teamAri: ID!) { atlassianTeamMembers(teamAri: $teamAri, first: 25) { edges { node { ... on AtlassianUser { id name } } } } }',
    { teamAri },
  );
  return (data.atlassianTeamMembers?.edges ?? []).flatMap((e) =>
    e.node?.id && e.node.name ? [{ accountId: e.node.id.replace('ari:cloud:identity::user/', ''), name: e.node.name }] : [],
  );
}

/**
 * Teams reachable from a person: their teams, plus the teams of everyone in those teams.
 * There is no curated "list all teams" query, so this walks the graph through people.
 */
// shortcut: two hops and at most maxPeople teammates, so teams with no link to the admin's circle are missed; add a persisted Cypher query if customers need every team.
export async function discoverTeams(
  accountId: string,
  maxPeople = 40,
  teamsOfFn: (id: string) => Promise<Team[]> = (id) => teamsOfUser(id),
  membersFn: (ari: string) => Promise<Member[]> = (ari) => teamMembers(ari),
): Promise<Team[]> {
  const teams = new Map((await teamsOfFn(accountId)).map((t) => [t.ari, t]));
  const people = new Set<string>();
  for (const members of await Promise.all([...teams.keys()].map(membersFn))) {
    for (const m of members) if (m.accountId !== accountId && people.size < maxPeople) people.add(m.accountId);
  }
  const ids = [...people];
  for (let i = 0; i < ids.length; i += 10) {
    const found = await Promise.all(ids.slice(i, i + 10).map((id) => teamsOfFn(id).catch(() => [] as Team[]))); // one unreadable profile should not hide the rest
    for (const t of found.flat()) teams.set(t.ari, t);
  }
  return [...teams.values()].sort((a, b) => a.name.localeCompare(b.name));
}
