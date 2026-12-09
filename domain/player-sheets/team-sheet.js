// The protection add-on's part of a player's score sheet: the island team they play on now, or null
// when they play alone. That is their own team when anyone else is on it; otherwise the first team
// (by owner name) they are a member or co-owner of. The team's name is "<owner>'s Team", which the
// Herald puts together so it can leave out a hidden owner's gamertag.
import { MAX_TEAM, TeamRole, roleOf } from '../protection/team-roster.js';

export function teamSheet(rosters, playerId) {
  if (!playerId) {
    return null;
  }
  const all = Array.isArray(rosters) ? rosters : [];
  const own = all.find(roster => roster.ownerId === playerId && roster.members.length > 0);
  const theirs = own ?? all
    .filter(roster => roster.ownerId !== playerId && roleOf(roster, playerId))
    .sort((a, b) => (a.ownerName || '').localeCompare(b.ownerName || '') || a.ownerId.localeCompare(b.ownerId))[0];
  if (!theirs) {
    return { team: null };
  }
  return {
    team: {
      owner_id: theirs.ownerId,
      owner_name: theirs.ownerName || null,
      role: roleOf(theirs, playerId) ?? TeamRole.MEMBER,
      size: Math.min(MAX_TEAM, theirs.members.length + 1),
    },
  };
}

// Everyone a team change can move: the owner and every member before and after.
export function playersOnTeams(...rosters) {
  const ids = new Set();
  for (const roster of rosters) {
    if (roster?.ownerId) {
      ids.add(roster.ownerId);
      roster.members.forEach(member => ids.add(member.playerId));
    }
  }
  return [...ids];
}
