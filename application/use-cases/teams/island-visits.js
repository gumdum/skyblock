// Teams and visiting use cases: Visit Islands and warps, open or closed islands, visitors, kick
// and ban, keeping closed and banned players out, and team chat. Islands come from main's facts,
// teams from protection's TEAM_FACTs; island settings and chat choices are this add-on's own.
import { claimSlotAt } from '../../../domain/protection/island-claims.js';
import { LOBBY_SPAWN } from '../../../domain/protection/lobby.js';
import { emptyRoster, isOnTeam, mayManage, normalizeRoster, roleOf, teamsOf } from '../../../domain/protection/team-roster.js';
import {
  EntryDecision, ban as banPlayer, checkKick, emptyIslandSettings, entryDecision, liftBansForTeam, mayBeMoved, setOpen as setIslandOpen,
  unban as unbanPlayer,
} from '../../../domain/teams/island-visits.js';
import {
  activeWarp, checkMayWarp, checkWarpStart, clearWarp as clearIslandWarp, mayGoHome as mayGoHomeRule, setWarp as setIslandWarp, visitList as listIslands, warpTarget, withoutWarp,
} from '../../../domain/teams/island-warp.js';
import { checkReturn } from '../../../domain/teams/warp-return.js';
import { chatLine, chatRecipients, chatTeam, cleanChatText, mayChatIn } from '../../../domain/teams/team-chat.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';

export function createIslandVisits(ports) {
  requirePorts(ports, ['claims', 'rosters', 'playerFacts', 'islandSettings', 'chatChoices']);
  const { claims, rosters, playerFacts, islandSettings, chatChoices } = ports;

  const activeClaimOf = ownerId => claims.all().find(claim => claim.ownerId === ownerId && !claim.retired) ?? null;
  const settingsOf = ownerId => islandSettings.get(ownerId) ?? emptyIslandSettings(ownerId);

  function ownerNameOf(ownerId) {
    return rosters.get(ownerId)?.ownerName
      || claims.all().find(claim => claim.ownerId === ownerId && claim.ownerName)?.ownerName
      || 'Unknown';
  }

  function rosterOf(ownerId) {
    return rosters.get(ownerId) ?? emptyRoster(ownerId, ownerNameOf(ownerId));
  }

  // Returns the team members to tell when this fact retires an island that was live (a Hardcore
  // death or Start Over), otherwise nobody. Facts replayed at startup have no earlier copy here,
  // so they never tell anyone.
  function recordClaim(fact) {
    const before = claims.get(fact.slot);
    claims.save(fact);
    const retiredNow = Boolean(before && !before.retired && fact.retired && fact.ownerId);
    return retiredNow ? rosterOf(fact.ownerId).members.map(entry => entry.playerId) : [];
  }

  function recordPlayer(fact) {
    playerFacts.save(fact);
  }

  // A player let onto a team is no longer banned from its islands.
  function recordTeam(fact) {
    const roster = normalizeRoster(fact);
    rosters.save(roster);
    const settings = islandSettings.get(roster.ownerId);
    if (settings) {
      const lifted = liftBansForTeam(settings, roster);
      if (lifted !== settings) {
        islandSettings.save(lifted);
      }
    }
  }

  // The island a player manages from where they stand: the one under them if they are its owner or
  // a co-owner, otherwise their own current island. Null if neither.
  function managedIsland(playerId, position, dimensionId) {
    const slot = claimSlotAt(position, dimensionId);
    const here = slot === null ? null : claims.get(slot);
    if (here && !here.retired && here.ownerId && mayManage(roleOf(rosterOf(here.ownerId), playerId))) {
      return here.ownerId;
    }
    return activeClaimOf(playerId) ? playerId : null;
  }

  function islandView(ownerId) {
    const claim = activeClaimOf(ownerId);
    const settings = settingsOf(ownerId);
    return { ownerId, ownerName: ownerNameOf(ownerId), claim, roster: rosterOf(ownerId), settings, warp: activeWarp(settings, claim) };
  }

  const movable = player => mayBeMoved({ mode: playerFacts.get(player.playerId)?.mode ?? null, onGround: player.onGround, exempt: player.exempt });

  // presence: [{ playerId, name, position, dimensionId, onGround, exempt }] for online players.
  function visitorsOn(ownerId, presence) {
    const claim = activeClaimOf(ownerId);
    if (!claim) {
      return [];
    }
    const roster = rosterOf(ownerId);
    return presence.filter(player => player.playerId !== ownerId && !isOnTeam(roster, player.playerId)
      && claimSlotAt(player.position, player.dimensionId) === claim.slot);
  }

  // Only someone on the island right now, and never a Hardcore, falling, or Creative player.
  function kick({ actorId, ownerId, playerId, name, presence }) {
    checkKick(rosterOf(ownerId), { actorId, playerId, name });
    const visitor = visitorsOn(ownerId, presence).find(player => player.playerId === playerId);
    if (!visitor) {
      throw new DomainError('not_visiting', `${name || 'That player'} is not on the island any more.`);
    }
    if (!movable(visitor)) {
      throw new DomainError('cannot_move', `${name || 'That player'} cannot be sent away right now (Hardcore players walk, and nobody is moved mid-fall). They still cannot build here.`);
    }
    return LOBBY_SPAWN;
  }

  function ban({ actorId, ownerId, playerId, name }) {
    const updated = banPlayer(settingsOf(ownerId), rosterOf(ownerId), { actorId, playerId, name });
    islandSettings.save(updated);
    return updated;
  }

  function unban({ actorId, ownerId, playerId }) {
    const updated = unbanPlayer(settingsOf(ownerId), rosterOf(ownerId), { actorId, playerId });
    islandSettings.save(updated);
    return updated;
  }

  function setOpen({ actorId, ownerId, open }) {
    const updated = setIslandOpen(settingsOf(ownerId), rosterOf(ownerId), { actorId, open });
    islandSettings.save(updated);
    return updated;
  }

  // ground: { floor, feet, head } from the Bedrock adapter (see standingBlocks).
  function setWarp({ actorId, ownerId, position, yaw, dimensionId, ground }) {
    const slot = claimSlotAt(position, dimensionId);
    const claim = slot === null ? null : claims.get(slot);
    const updated = setIslandWarp(settingsOf(ownerId), rosterOf(ownerId), { actorId, position, yaw, dimensionId, claim, ground });
    islandSettings.save(updated);
    return updated;
  }

  function clearWarp({ actorId, ownerId }) {
    const updated = clearIslandWarp(settingsOf(ownerId), rosterOf(ownerId), { actorId });
    islandSettings.save(updated);
    return updated;
  }

  // The floor under the warp was gone when someone arrived.
  function breakWarp(ownerId) {
    const settings = islandSettings.get(ownerId);
    if (settings?.warp) {
      islandSettings.save(withoutWarp(settings));
    }
  }

  function visitList(viewerId, isOnline) {
    const islands = claims.all()
      .filter(claim => claim.ownerId && !claim.retired)
      .map(claim => ({ claim, roster: rosterOf(claim.ownerId), settings: settingsOf(claim.ownerId) }));
    return listIslands({ viewerId, islands, isOnline });
  }

  const mayGoHome = playerId => mayGoHomeRule(playerFacts.get(playerId));

  // Warps leave from an island still in play; throws a readable DomainError anywhere else.
  function checkStart({ position, dimensionId }) {
    const slot = claimSlotAt(position, dimensionId);
    checkWarpStart({ position, dimensionId, claim: slot === null ? null : claims.get(slot) ?? null });
  }

  // Where a warp to ownerId's island lands, or an error the player can read.
  function warpTo({ playerId, ownerId }) {
    checkMayWarp(playerFacts.get(playerId));
    const warp = warpTarget({ viewerId: playerId, claim: activeClaimOf(ownerId), roster: rosterOf(ownerId), settings: settingsOf(ownerId) });
    if (!warp) {
      throw new DomainError('warp_gone', `${ownerNameOf(ownerId)}'s island cannot be visited right now.`);
    }
    return warp;
  }

  // Where Return lands for `point` (domain/teams/warp-return.js), or an error the player can read.
  function returnTo({ playerId, point }) {
    checkMayWarp(playerFacts.get(playerId));
    const claim = point ? claims.get(point.slot) ?? null : null;
    const ownerId = claim?.ownerId ?? null;
    return checkReturn({
      playerId, point, claim, roster: ownerId ? rosterOf(ownerId) : null, settings: ownerId ? islandSettings.get(ownerId) : null,
    });
  }

  // The players standing where they may not be and who may be moved: [{ playerId, decision, ownerName }].
  function unwelcome(presence) {
    const out = [];
    for (const player of presence.filter(movable)) {
      const slot = claimSlotAt(player.position, player.dimensionId);
      const claim = slot === null ? null : claims.get(slot);
      if (!claim?.ownerId || claim.retired) {
        continue;
      }
      const decision = entryDecision({ playerId: player.playerId, claim, roster: rosterOf(claim.ownerId), settings: islandSettings.get(claim.ownerId) });
      if (decision !== EntryDecision.WELCOME) {
        out.push({ playerId: player.playerId, decision, ownerName: claim.ownerName || 'Unknown' });
      }
    }
    return out;
  }

  function chatTeamsOf(playerId) {
    return teamsOf(rosters.all(), playerId);
  }

  function chooseChatTeam(playerId, ownerId) {
    if (!mayChatIn(rosterOf(ownerId), playerId)) {
      throw new DomainError('not_member', 'You are not on that team.');
    }
    chatChoices.save({ playerId, ownerId });
  }

  function currentChatTeam(playerId) {
    return chatTeam(rosters.all(), playerId, chatChoices.get(playerId)?.ownerId ?? null);
  }

  // The line and who receives it. The text is never logged.
  function prepareChat({ playerId, senderName, text }) {
    const roster = currentChatTeam(playerId);
    const cleaned = cleanChatText(text);
    return { recipients: chatRecipients(roster), line: chatLine({ teamName: roster.ownerName || ownerNameOf(roster.ownerId), senderName, text: cleaned }) };
  }

  return Object.freeze({
    recordClaim, recordPlayer, recordTeam, managedIsland, islandView, visitorsOn, kick, ban, unban, setOpen,
    setWarp, clearWarp, breakWarp, visitList, mayGoHome, checkStart, warpTo, returnTo, unwelcome, chatTeamsOf, chooseChatTeam, currentChatTeam, prepareChat,
    ownerNameOf,
  });
}
