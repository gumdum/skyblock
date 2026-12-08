// Expedition use cases: the gates on Expedition Island, travelling there and back, and starting,
// entering, and leaving a team's permanent copy of each expedition (see expedition-bindings.js).
// Which gates a player has opened comes from the challenges add-on's CHALLENGE_FACT; who is on
// whose team comes from protection's TEAM_FACT; islands and runs come from main's PLAYER_FACT.
import { EXPEDITIONS, GATE_ORDER, findExpedition, removesSpawnedMob } from '../../../domain/expeditions/expedition-catalog.js';
import { progressForRun, isUnlocked, unlockText } from '../../../domain/expeditions/expedition-unlocks.js';
import {
  ISLAND_ARRIVAL, buildIslandBlueprint, gateAt, gateLayout, isOnIsland, islandSignature,
} from '../../../domain/expeditions/expedition-island.js';
import {
  COPY_REVISION, InstanceState, instanceArea, instanceCentre, instanceIndexAt, isDueForClearing, markOpen,
  checkOperatorMayClear, isOutdatedDesign, noteOccupancy, openInstance, startClearing, teamCopy, withExtraBounds,
} from '../../../domain/expeditions/instance-pool.js';
import {
  bind, boundIndex, isOnTeamOf, normalizeExplorer, noteRun, startNewLife, teamChoices, unbind, withoutWarning,
} from '../../../domain/expeditions/expedition-bindings.js';
import { clearPlan } from '../../../domain/expeditions/instance-clearing.js';
import { blueprintFor } from '../../../domain/expeditions/blueprints/index.js';
import { exitArchBounds, isInBounds } from '../../../domain/expeditions/blueprints/blueprint-kit.js';
import { checkMayEnter, checkMayTrip, normalizeReturnPoint } from '../../../domain/expeditions/expedition-trips.js';
import { mobRulesFor } from '../../../domain/expeditions/expedition-mobs.js';
import { villagerPadBox } from '../../../domain/expeditions/villager-trips.js';
import { isLockedGround } from '../../../domain/expeditions/expedition-ground.js';
import { emptyPlaced, isLockableKind, isPlaced, withPlaced, withoutPlaced } from '../../../domain/expeditions/placed-blocks.js';
import { normalizeRoster } from '../../../domain/protection/team-roster.js';
import { deriveSeed } from '../../../domain/shared/value-objects/seeded-random.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { JobKind } from './instance-builder.js';
import { requirePorts } from '../../ports/ports.js';

export function createExpeditions(ports, { onBuilt = () => {}, onBuildFailed = () => {}, onBounds = () => {} } = {}) {
  requirePorts(ports, ['instances', 'explorers', 'returnPoints', 'playerFacts', 'challengeFacts', 'rosters', 'islandState', 'time', 'builder', 'placed']);
  const { instances, explorers, returnPoints, playerFacts, challengeFacts, rosters, islandState, time, builder, placed } = ports;

  const OPERATOR = 'operator';
  const keyOf = index => `instance:${index}`;
  const pointOf = playerId => returnPoints.get(playerId) ?? normalizeReturnPoint({ playerId });
  const savePoint = point => (point.location || point.gateId ? returnPoints.save(point) : returnPoints.remove(point.playerId));
  const explorerOf = playerId => explorers.get(playerId) ?? normalizeExplorer({ playerId });
  const lifeOf = playerId => explorerOf(playerId).life;
  const isLiveCopy = instance => Boolean(instance) && instance.state !== InstanceState.CLEARING;
  const progressOf = instance => (instance.state === InstanceState.BUILDING
    ? { progress: builder.progressOf(keyOf(instance.index)), queued: builder.waitingAhead(keyOf(instance.index)) }
    : { progress: null, queued: 0 });

  // The copy a player is bound to for an expedition, or null. A binding to a copy that is gone
  // (cleared when its owner started over, its design changed, or by the operator) does not count.
  function boundCopy(playerId, expeditionId) {
    const index = boundIndex(explorerOf(playerId), expeditionId);
    const instance = index === null ? null : instances.get(index);
    return isLiveCopy(instance) && instance.expeditionId === expeditionId ? instance : null;
  }

  // Whether a player may go into a copy right now: bound to it and still on its team, or not yet
  // bound to any copy of it and on the team whose current copy it is.
  function mayUse(playerId, instance) {
    if (!isOnTeamOf(rosters.all(), playerId, instance.ownerId)) {
      return false;
    }
    const bound = boundCopy(playerId, instance.expeditionId);
    return bound ? bound.index === instance.index : instance.life === lifeOf(instance.ownerId);
  }

  function unlockedFor(playerId, expedition) {
    const fact = playerFacts.get(playerId);
    return Boolean(expedition) && isUnlocked(expedition, progressForRun(challengeFacts.get(playerId), fact));
  }

  // A copy's layout, from its square and seed (the shipwreck's treasure depends on the seed).
  // Asked for often (every block an explosion reaches), so each is worked out once.
  const layouts = new Map();
  function layoutOf(instance) {
    const key = `${instance.index}:${instance.expeditionId}:${instance.seed}`;
    if (!layouts.has(key)) {
      if (layouts.size > 64) {
        layouts.clear();
      }
      layouts.set(key, blueprintFor(instance.expeditionId).layout(instanceCentre(instance.index), instance.seed));
    }
    return layouts.get(key);
  }

  // ---- building and clearing ---------------------------------------------------------------
  function queueBuild(instance) {
    const expedition = findExpedition(instance.expeditionId);
    const blueprint = blueprintFor(instance.expeditionId);
    const steps = blueprint.steps(instanceCentre(instance.index), expedition, instance.seed);
    builder.enqueue({
      key: keyOf(instance.index),
      kind: JobKind.BUILD,
      tiles: [{ bounds: instanceArea(instance.index), steps }],
      onBounds: bounds => {
        onBounds(instance, bounds);
        const current = instances.get(instance.index);
        if (current) {
          instances.save(withExtraBounds(current, bounds));
        }
      },
      onDone: () => {
        const current = instances.get(instance.index);
        if (current?.state === InstanceState.BUILDING) {
          const opened = markOpen(current, time.now());
          instances.save(opened);
          onBuilt(opened);
        }
      },
      onFailed: () => {
        const current = instances.get(instance.index);
        if (current) {
          queueClear(startClearing(current));
          onBuildFailed(current);
        }
      },
    });
  }

  function queueClear(instance) {
    instances.save(instance);
    enqueueClear(instance);
  }

  // Queues the clearing job unless it is already queued or running.
  function enqueueClear(instance) {
    builder.enqueue({
      key: keyOf(instance.index),
      kind: JobKind.CLEAR,
      tiles: clearPlan(instance),
      onDone: () => {
        instances.remove(instance.index);
        placed.remove(instance.index);
      },
      onFailed: () => {}, // stays CLEARING; upkeep queues it again
    });
  }

  // At startup: build the island if it changed, and finish anything a restart interrupted.
  // Returns the copies it clears because they were built by older blueprints: those from before
  // bedrock ground that nobody is bound to yet, and every copy built from an older design of its
  // expedition, whose teams are released so their next trip builds the new design.
  function resume() {
    const signature = islandSignature();
    if (islandState.get() !== signature) {
      const island = buildIslandBlueprint();
      builder.enqueue({ key: 'island', kind: JobKind.ISLAND, tiles: [{ bounds: island.bounds, steps: island.steps }], onDone: () => islandState.save(signature) });
    }
    for (const instance of instances.all()) {
      if (instance.state !== InstanceState.OPEN) {
        queueClear(startClearing(instance));
      }
    }
    const redesigned = instances.all().filter(instance => isLiveCopy(instance) && isOutdatedDesign(instance, findExpedition(instance.expeditionId)));
    for (const instance of redesigned) {
      releaseBindingsTo(instance);
      queueClear(startClearing(instance));
    }
    const bound = boundIndexes();
    const outdated = instances.all().filter(instance => isLiveCopy(instance) && instance.revision < COPY_REVISION && !bound.has(instance.index));
    outdated.forEach(instance => queueClear(startClearing(instance)));
    retireOrphans();
    return [
      ...redesigned.map(instance => ({ instance, reason: 'design' })),
      ...outdated.map(instance => ({ instance, reason: 'revision' })),
    ];
  }

  // Releases everyone bound to a copy; returns their player ids.
  function releaseBindingsTo(instance) {
    const released = [];
    for (const explorer of explorers.all()) {
      if (boundIndex(explorer, instance.expeditionId) === instance.index) {
        explorers.save(unbind(explorer, instance.expeditionId));
        released.push(explorer.playerId);
      }
    }
    return released;
  }

  const boundIndexes = () => new Set(explorers.all().flatMap(explorer => Object.values(explorer.bindings)));

  // Copies from an owner's earlier life that nobody is bound to any more are cleared: after a
  // Hardcore death nobody can ever use them again.
  function retireOrphans() {
    const bound = boundIndexes();
    const retired = [];
    for (const instance of instances.all()) {
      if (isLiveCopy(instance) && instance.ownerId !== OPERATOR && instance.life < lifeOf(instance.ownerId) && !bound.has(instance.index)) {
        queueClear(startClearing(instance));
        retired.push(instance);
      }
    }
    return retired;
  }

  // ---- facts -----------------------------------------------------------------------------------
  // A player's facts. A run later than the last one heard means they started over: see
  // startOver. Returns { startedOver, retired }.
  function recordPlayer(fact) {
    playerFacts.save(fact);
    const explorer = explorerOf(fact.playerId);
    const noted = noteRun(explorer, fact.active ? fact.run : null);
    if (noted.explorer === explorer) {
      return { startedOver: false, retired: [] };
    }
    explorers.save(noted.explorer);
    return { startedOver: noted.startedOver, retired: noted.startedOver ? retireCopiesOf(fact.playerId) : [] };
  }

  // A player who starts over (see expedition-bindings.js) has a new life with no bindings; every
  // copy they own from before is cleared, and everyone bound to it released, so whoever is inside
  // is sent back to its gate (strays). Returns the copies cleared.
  function retireCopiesOf(ownerId) {
    const life = lifeOf(ownerId);
    const retired = instances.all().filter(instance => isLiveCopy(instance) && instance.ownerId === ownerId && instance.life < life);
    for (const instance of retired) {
      releaseBindingsTo(instance);
      queueClear(startClearing(instance));
    }
    return retired;
  }

  function recordChallenge(fact) {
    challengeFacts.save(fact);
  }

  function recordTeam(fact) {
    rosters.save(normalizeRoster(fact));
  }

  // ---- gates -----------------------------------------------------------------------------------
  // What a gate shows a player: the copy they are bound to (and whether they may still go in), or
  // else each of their teams' copies, to enter, wait for, or start.
  function gateView(playerId, gateId, playerName = '') {
    const expedition = findExpedition(gateId);
    const fact = playerFacts.get(playerId);
    const teams = rosters.all();
    const all = instances.all();
    const nameOf = ownerId => (ownerId === playerId ? playerName || fact?.name || '' : teams.find(roster => roster.ownerId === ownerId)?.ownerName ?? '');
    const bound = expedition ? boundCopy(playerId, gateId) : null;
    const choices = expedition && !bound
      ? teamChoices(teams, playerId, nameOf(playerId)).map(team => {
        const copy = teamCopy(all, { ownerId: team.ownerId, expeditionId: gateId, life: lifeOf(team.ownerId) });
        return Object.freeze({ ...team, copy, ...(copy ? progressOf(copy) : { progress: null, queued: 0 }) });
      })
      : [];
    return {
      gateId,
      expedition,
      active: Boolean(fact?.active),
      hardcore: fact?.mode === 'hardcore',
      unlocked: unlockedFor(playerId, expedition),
      requirement: expedition ? unlockText(expedition) : 'This gate opens in a later update.',
      skipWarning: explorerOf(playerId).skipWarning,
      bound: bound
        ? Object.freeze({ instance: bound, own: bound.ownerId === playerId, ownerName: nameOf(bound.ownerId) || bound.ownerName, mayEnter: mayUse(playerId, bound), ...progressOf(bound) })
        : null,
      choices,
    };
  }

  function requireEntry(playerId, expedition) {
    const fact = playerFacts.get(playerId);
    checkMayEnter({ active: Boolean(fact?.active), unlocked: unlockedFor(playerId, expedition), expedition });
  }

  // Builds a team's copy of an expedition. ownerId is the team (the player's own by default).
  function start({ playerId, playerName, gateId, ownerId = playerId }) {
    const expedition = findExpedition(gateId);
    if (!expedition) {
      throw new DomainError('no_expedition', 'This gate opens in a later update.');
    }
    requireEntry(playerId, expedition);
    if (boundCopy(playerId, gateId)) {
      throw new DomainError('bound', `You already have your ${expedition.title}. It is the one you first went into.`);
    }
    const teams = rosters.all();
    if (!isOnTeamOf(teams, playerId, ownerId)) {
      throw new DomainError('not_team', 'You are not on that team.');
    }
    const now = time.now();
    const ownerName = ownerId === playerId ? playerName : teams.find(roster => roster.ownerId === ownerId)?.ownerName ?? '';
    const instance = openInstance(instances.all(), {
      expeditionId: gateId, ownerId, ownerName, life: lifeOf(ownerId), startedBy: playerId, seed: deriveSeed(ownerId, gateId, now) >>> 0, now,
      design: expedition.design ?? 1,
    });
    instances.save(instance);
    queueBuild(instance);
    return instance;
  }

  // From the server console, for testing a build with nobody online: no unlock needed, and cleared
  // once empty (or at once with endForOperator), unlike players' copies.
  function startForOperator(gateId) {
    const expedition = findExpedition(gateId);
    if (!expedition) {
      throw new DomainError('no_expedition', `No expedition named ${gateId}.`);
    }
    const now = time.now();
    const instance = openInstance(instances.all(), { expeditionId: gateId, ownerId: OPERATOR, ownerName: 'Operator', seed: deriveSeed(OPERATOR, gateId, now) >>> 0, now, design: expedition.design ?? 1 });
    instances.save(instance);
    queueBuild(instance);
    return instance;
  }

  // From the server console: clears a player's (or team's) copy of an expedition so their next
  // trip builds a fresh one from the current blueprints. Everyone bound to it is released.
  // `presence`: everyone on the server now, as for upkeep.
  function clearCopyForOperator({ ownerName, expeditionId, presence }) {
    const name = String(ownerName ?? '').trim().toLowerCase();
    const matches = instances.all().filter(instance => isLiveCopy(instance) && instance.ownerId !== OPERATOR
      && instance.expeditionId === expeditionId && String(instance.ownerName).toLowerCase() === name);
    if (matches.length !== 1) {
      throw new DomainError('no_single_copy', `${matches.length} copies of ${expeditionId} owned by ${ownerName}; expected one.`);
    }
    const [instance] = matches;
    const occupied = presence.some(entry => instanceIndexAt(entry.position, entry.dimensionId) === instance.index);
    checkOperatorMayClear(instance, { occupied });
    const released = releaseBindingsTo(instance);
    queueClear(startClearing(instance));
    return { instance, released };
  }

  function endForOperator() {
    const ended = instances.all().filter(instance => instance.ownerId === OPERATOR && instance.state === InstanceState.OPEN);
    if (!ended.length) {
      throw new DomainError('none_open', 'No operator test expedition is open.');
    }
    ended.forEach(instance => queueClear(startClearing(instance)));
    return ended;
  }

  // Into a copy through its gate. The first entry binds the player to it for good; `skipWarning`
  // records that they turned off the warning about that. Returns where to put the player.
  function enter({ playerId, index, onGround, skipWarning = false }) {
    checkMayTrip({ onGround });
    const instance = instances.get(index);
    if (!instance || instance.state !== InstanceState.OPEN) {
      throw new DomainError('not_ready', 'That expedition is not ready.');
    }
    const expedition = findExpedition(instance.expeditionId);
    const bound = boundCopy(playerId, instance.expeditionId);
    if (bound && bound.index !== index) {
      throw new DomainError('bound_elsewhere', `You are bound to a different ${expedition?.title ?? 'expedition'}.`);
    }
    if (!mayUse(playerId, instance)) {
      throw new DomainError('not_team', 'That expedition belongs to a team you are not on.');
    }
    requireEntry(playerId, expedition);
    let explorer = explorerOf(playerId);
    if (!bound) {
      explorer = bind(unbind(explorer, instance.expeditionId), instance.expeditionId, index);
    }
    explorers.save(skipWarning ? withoutWarning(explorer) : explorer);
    savePoint(normalizeReturnPoint({ ...pointOf(playerId), gateId: instance.expeditionId, index }));
    instances.save(noteOccupancy(instance, { occupied: true, now: time.now() }));
    return { arrival: layoutOf(instance).arrival, instance, bound: !bound };
  }

  // Out of an expedition, back in front of its gate.
  function leave({ playerId, position, dimensionId, onGround }) {
    const index = instanceIndexAt(position, dimensionId);
    const instance = index === null ? null : instances.get(index);
    if (!instance) {
      throw new DomainError('not_inside', 'You are not on an expedition.');
    }
    checkMayTrip({ onGround });
    savePoint(normalizeReturnPoint({ ...pointOf(playerId), gateId: null, index: null }));
    return gateLayout(instance.expeditionId).returnSpot;
  }

  function isOnExit(position, dimensionId) {
    const index = instanceIndexAt(position, dimensionId);
    const instance = index === null ? null : instances.get(index);
    if (!instance || instance.state !== InstanceState.OPEN) {
      return false;
    }
    const x = Math.floor(position.x);
    const y = Math.floor(position.y + 0.01) - 1;
    const z = Math.floor(position.z);
    return layoutOf(instance).exitPad.some(cell => cell.x === x && cell.y === y && cell.z === z);
  }

  // ---- Expedition Island travel ---------------------------------------------------------------
  function travel({ playerId, position, dimensionId, onGround }) {
    if (isOnIsland(position, dimensionId)) {
      throw new DomainError('already_here', 'You are already on Expedition Island.');
    }
    if (instanceIndexAt(position, dimensionId) !== null) {
      throw new DomainError('inside', 'Leave your expedition first.');
    }
    checkMayTrip({ onGround });
    savePoint(normalizeReturnPoint({ playerId, location: position, dimensionId }));
    return ISLAND_ARRIVAL;
  }

  function returnBack({ playerId, position, dimensionId, onGround }) {
    const point = pointOf(playerId);
    if (!point.location) {
      throw new DomainError('no_return', 'There is nowhere to return to. Walk back over the bridge to the lobby.');
    }
    if (!isOnIsland(position, dimensionId)) {
      throw new DomainError('not_on_island', 'Return works from Expedition Island.');
    }
    checkMayTrip({ onGround });
    savePoint(normalizeReturnPoint({ playerId, gateId: point.gateId, index: point.index }));
    return { location: point.location, dimensionId: point.dimensionId };
  }

  // What the Realm Book page shows for a player standing where they are.
  function statusOf(playerId, position, dimensionId) {
    const index = instanceIndexAt(position, dimensionId);
    const inside = index === null ? null : instances.get(index);
    const bound = [...EXPEDITIONS].sort((a, b) => GATE_ORDER.indexOf(a.id) - GATE_ORDER.indexOf(b.id))
      .map(expedition => ({ expedition, instance: boundCopy(playerId, expedition.id) }))
      .filter(entry => entry.instance)
      .map(({ expedition, instance }) => Object.freeze({
        expedition, instance, own: instance.ownerId === playerId, mayEnter: mayUse(playerId, instance),
        ownerName: instance.ownerId === playerId ? '' : rosters.get(instance.ownerId)?.ownerName || instance.ownerName,
      }));
    return {
      onIsland: isOnIsland(position, dimensionId),
      inside: inside ? { instance: inside, expedition: findExpedition(inside.expeditionId) } : null,
      canReturn: Boolean(pointOf(playerId).location),
      bound,
      gates: blueprintGates(playerId),
    };
  }

  function blueprintGates(playerId) {
    return [...EXPEDITIONS].sort((a, b) => GATE_ORDER.indexOf(a.id) - GATE_ORDER.indexOf(b.id))
      .map(expedition => ({ expedition, unlocked: unlockedFor(playerId, expedition), requirement: unlockText(expedition) }));
  }

  // ---- upkeep ----------------------------------------------------------------------------------
  // presence: [{ playerId, position, dimensionId }] for online players. Retries failed clearings and
  // clears the operator's test copies once nobody has been inside for a while. Players' copies are
  // never cleared.
  function upkeep(presence) {
    const now = time.now();
    const occupied = new Set(presence.map(entry => instanceIndexAt(entry.position, entry.dimensionId)).filter(index => index !== null));
    const cleared = [];
    for (const instance of instances.all()) {
      if (instance.state === InstanceState.CLEARING) {
        enqueueClear(instance); // picks up a clearing that failed
        continue;
      }
      if (instance.state !== InstanceState.OPEN || instance.ownerId !== OPERATOR) {
        continue;
      }
      const noted = noteOccupancy(instance, { occupied: occupied.has(instance.index), now });
      if (isDueForClearing(noted, now)) {
        queueClear(startClearing(noted));
        cleared.push(noted);
      } else if (noted !== instance) {
        instances.save(noted);
      }
    }
    return cleared;
  }

  // Who is inside which open instance right now: one target per mob rule of that expedition
  // (its monsters, then any sea life), each with the layout's spots for that rule and where the
  // players inside stand (monsters keep their distance from them, see expedition-mobs.js).
  function mobTargets(presence) {
    const targets = [];
    const seen = new Set();
    for (const entry of presence) {
      const index = instanceIndexAt(entry.position, entry.dimensionId);
      const instance = index === null ? null : instances.get(index);
      if (instance?.state !== InstanceState.OPEN || seen.has(index)) {
        continue;
      }
      seen.add(index);
      const layout = layoutOf(instance);
      const players = presence
        .filter(other => instanceIndexAt(other.position, other.dimensionId) === index)
        .map(other => other.position);
      for (const rule of mobRulesFor(instance.expeditionId)) {
        const anchors = layout[rule.anchors ?? 'anchors'] ?? [];
        if (anchors.length) {
          targets.push({ index, rule, anchors, players });
        }
      }
    }
    return targets;
  }

  // A player in a copy they did not come into by its gate (a Nether portal, an elytra, an ender
  // pearl), or may no longer use (they left its team, or it is gone), goes to its gate, or the
  // island's middle. Only the copy a player is bound to and may use is theirs to stand in.
  // Returns where to move them, or null to leave them be.
  function strayDestination({ playerId, position, dimensionId }) {
    const index = instanceIndexAt(position, dimensionId);
    if (index === null) {
      return null;
    }
    const instance = instances.get(index);
    if (instance?.state === InstanceState.OPEN && boundCopy(playerId, instance.expeditionId)?.index === index && mayUse(playerId, instance)) {
      return null;
    }
    const point = pointOf(playerId);
    savePoint(normalizeReturnPoint({ ...point, gateId: null, index: null }));
    const gateId = instance?.expeditionId ?? point.gateId;
    return gateId ? gateLayout(gateId).returnSpot : ISLAND_ARRIVAL;
  }

  // Everyone standing where they do not belong, with where to send them. Creative and Spectator
  // players (operators looking round, test copies included) are left be.
  function strays(presence) {
    return presence
      .filter(entry => !entry.exempt)
      .map(entry => ({ playerId: entry.playerId, spot: strayDestination(entry) }))
      .filter(entry => entry.spot);
  }

  // A death ends any trip: the player respawns at home (or starts a new Hardcore run). A Hardcore
  // death starts over at once: a new life, every copy they own cleared and its team released, and
  // copies nobody can use any more cleared. Returns { released, retired }.
  function playerDied(playerId) {
    returnPoints.remove(playerId);
    const fact = playerFacts.get(playerId);
    if (!fact?.active || fact.mode !== 'hardcore') {
      return { released: false, retired: [] };
    }
    explorers.save(startNewLife(explorerOf(playerId)));
    return { released: true, retired: [...retireCopiesOf(playerId), ...retireOrphans()] };
  }

  function portalOf(index) {
    const instance = instances.get(index);
    return instance?.state === InstanceState.OPEN ? layoutOf(instance).portal ?? null : null;
  }

  function instanceAt(position, dimensionId) {
    const index = instanceIndexAt(position, dimensionId);
    return index === null ? null : instances.get(index);
  }

  // Whether a block belongs to an expedition's exit arch, which nobody may break or build on.
  function isExitArch(position, dimensionId) {
    const instance = instanceAt(position, dimensionId);
    return Boolean(instance) && isInBounds(position, exitArchBounds(layoutOf(instance)));
  }

  // Whether a mob that just appeared here is a wild one to remove (see removesSpawnedMob).
  function removesMob({ isMob, isMonster, ours, cause, typeId, position, dimensionId }) {
    const instance = instanceAt(position, dimensionId);
    return Boolean(instance) && removesSpawnedMob(findExpedition(instance.expeditionId), { isMob, isMonster, ours, cause, typeId });
  }

  // Whether nobody may break or blow up a block of this type here: an expedition's ground (see
  // expedition-ground.js), all but the spots meant to be dug.
  // A spot where a player placed a block stays theirs to break (placed-blocks.js).
  function isLockedBlock(position, dimensionId, typeId) {
    const instance = instanceAt(position, dimensionId);
    if (!instance || !isLockedGround(findExpedition(instance.expeditionId), layoutOf(instance), position, typeId)) {
      return false;
    }
    return !isPlaced(placed.get(instance.index), instanceCentre(instance.index), position);
  }

  // A player placed a block in a copy: a spot of a locked kind is remembered, so it can be broken.
  function notePlaced(position, dimensionId, typeId) {
    const instance = instanceAt(position, dimensionId);
    if (!instance || instance.state !== InstanceState.OPEN || !isLockableKind(findExpedition(instance.expeditionId), typeId)) {
      return false;
    }
    placed.save(withPlaced(placed.get(instance.index) ?? emptyPlaced(instance.index), instanceCentre(instance.index), position));
    return true;
  }

  // A block was broken: a remembered spot is forgotten again.
  function noteRemoved(position, dimensionId) {
    const instance = instanceAt(position, dimensionId);
    const record = instance ? placed.get(instance.index) : null;
    if (!record || !isPlaced(record, instanceCentre(instance.index), position)) {
      return false;
    }
    placed.save(withoutPlaced(record, instanceCentre(instance.index), position));
    return true;
  }

  // Where the X on a treasure map is, for someone at this spot: the buried chest of the copy they
  // are in, or null outside a copy with buried treasure.
  function treasureAt(position, dimensionId) {
    const instance = instanceAt(position, dimensionId);
    return instance && instance.state === InstanceState.OPEN ? layoutOf(instance).treasure ?? null : null;
  }

  // For a player on the exit pad of an expedition that lets villagers go home (the Village): the
  // box where villagers count as on the pad. Otherwise null.
  function villagerPadAt(position, dimensionId) {
    const instance = instanceAt(position, dimensionId);
    if (!instance || !findExpedition(instance.expeditionId)?.takesVillagersHome || !isOnExit(position, dimensionId)) {
      return null;
    }
    return villagerPadBox(layoutOf(instance).exitPad);
  }

  return Object.freeze({
    resume, startForOperator, endForOperator, clearCopyForOperator, recordPlayer, recordChallenge, recordTeam, gateView, gateAt, start, enter, leave, isOnExit,
    travel, returnBack, statusOf, upkeep, mobTargets, strayDestination, strays, playerDied, portalOf, instanceAt,
    isExitArch, removesMob, isLockedBlock, notePlaced, noteRemoved, treasureAt, villagerPadAt,
  });
}
