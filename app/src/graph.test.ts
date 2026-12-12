import { describe, expect, it } from 'vitest';
import { discoverTeams, Member, Team } from './graph';

const team = (n: string): Team => ({ ari: `ari:cloud:identity::team/${n}`, name: n });
const teamsOf: Record<string, Team[]> = { me: [team('Alpha')], bob: [team('Alpha'), team('Beta')], eve: [team('Gamma')], broken: [] };
const members: Record<string, Member[]> = {
  [team('Alpha').ari]: ['me', 'bob', 'eve', 'broken'].map((accountId) => ({ accountId, name: accountId })),
};

describe('discoverTeams', () => {
  const fetchTeams = async (id: string) => {
    if (id === 'broken') throw new Error('no access');
    return teamsOf[id] ?? [];
  };
  const fetchMembers = async (ari: string) => members[ari] ?? [];

  it('returns own teams plus teammates teams, deduplicated and sorted, skipping failures', async () => {
    const result = await discoverTeams('me', 40, fetchTeams, fetchMembers);
    expect(result.map((t) => t.name)).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('caps the number of teammates looked up', async () => {
    const result = await discoverTeams('me', 1, fetchTeams, fetchMembers);
    expect(result.map((t) => t.name)).toEqual(['Alpha', 'Beta']);
  });
});
