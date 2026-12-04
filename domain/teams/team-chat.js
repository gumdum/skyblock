// Team chat: a line to the online members of one team. A player on several teams picks which one
// their team chat goes to; until they do, it goes to their own team, or to the first team they are
// on. Team chat text is never logged.
import { DomainError } from '../shared/errors/domain-error.js';
import { isOnTeam, memberIds, teamsOf } from '../protection/team-roster.js';

export const MAX_CHAT_LENGTH = 200;

// Strips formatting codes and line breaks; the rest is the player's own words.
export function cleanChatText(text) {
  const cleaned = String(text ?? '').replace(/§./gu, '').replace(/§/gu, '').replace(/[\r\n\t]+/gu, ' ').replace(/ {2,}/gu, ' ').trim();
  if (!cleaned) {
    throw new DomainError('empty_message', 'Type a message for your team.');
  }
  return cleaned.slice(0, MAX_CHAT_LENGTH);
}

// rosters: every known team. choice: the owner id the player picked, or null.
export function chatTeam(rosters, playerId, choice) {
  const teams = teamsOf(rosters, playerId);
  if (!teams.length) {
    throw new DomainError('no_team', 'You are not on a team yet. Invite someone under Island Team in the Realm Book.');
  }
  return teams.find(team => team.ownerId === choice)
    ?? teams.find(team => team.ownerId === playerId)
    ?? teams[0];
}

export function chatRecipients(roster) {
  return [roster.ownerId, ...memberIds(roster)];
}

export function chatLine({ teamName, senderName, text }) {
  return `§b[${teamName}'s Team] §f${senderName}§7: §f${text}`;
}

export const mayChatIn = (roster, playerId) => roster.ownerId === playerId || isOnTeam(roster, playerId);
