// Expedition use cases: the gates on Expedition Island, travelling there and back, starting,
// joining, entering, and leaving a party's private instance, and clearing instances nobody uses.
// Which gates a player has opened comes from the challenges add-on's CHALLENGE_FACT; who is on
// whose team comes from protection's TEAM_FACT; islands and runs come from main's PLAYER_FACT.
import { EXPEDITIONS, GATE_ORDER, findExpedition, removesSpawnedMob } from '../../../domain/expeditions/expedition-catalog.js';
import { completedForRun, isUnlocked, unlockText } from '../../../domain/expeditions/expedition-unlocks.js';
import {
  ISLAND_ARRIVAL, buildIslandBlueprint, gateAt, gateLayout, isOnIsland, islandSignature,
} from '../../../domain/expeditions/expedition-island.js';
import {
  InstanceState, instanceArea, instanceCentre, instanceIndexAt, isDueForClearing, markOpen, mayJoin,
  noteOccupancy, openInstance, ownedBy, park, startClearing, unpark, withExtraBounds,
} from '../../../domain/expeditions/instance-pool.js';
import { clearPlan } from '../../../domain/expeditions/instance-clearing.js';
import { blueprintFor } from '../../../domain/expeditions/blueprints/index.js';
import { exitArchBounds, isInBounds } from '../../../domain/expeditions/blueprints/blueprint-kit.js';
import { checkMayEnter, checkMayTrip, normalizeReturnPoint } from '../../../domain/expeditions/expedition-trips.js';
import { mobRuleFor } from '../../../domain/expeditions/expedition-mobs.js';
import { normalizeRoster } from '../../../domain/protection/team-roster.js';
import { deriveSeed } from '../../../domain/shared/value-objects/seeded-random.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { JobKind } from './instance-builder.js';
import { requirePorts } from '../../ports/ports.js';

export function createExpeditions(ports, { onBuilt = () => {}, onBuildFailed = () => {}, onBounds = () => {} } = {}) {
  requirePorts(ports, ['instances', 'returnPoints', 'playerFacts', 'challengeFacts', 'rosters', 'islandState', 'time', 'builder']);
  const { instances, returnPoints, playerFacts, challengeFacts, rosters, islandState, time, builder } = ports;

  const keyOf = index => `instance:${index}`;
  const pointOf = playerId => returnPoints.get(playerId) ?? normalizeReturnPoint({ playerId });
  const savePoint = point => (point.location || point.gateId ? returnPoints.save(point) : returnPoints.remove(point.playerId));

  function unlockedFor(playerId, expedition) {
    const fact = playerFacts.get(playerId);
    return Boolean(expedition) && isUnlocked(expedition, completedForRun(challengeFacts.get(playerId), fact));
  }

  function layoutOf(instance) {
    return blueprintFor(instance.expeditionId).layout(instanceCentre(instance.index));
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
      onDone: () => instances.remove(instance.index),
      onFailed: () => {}, // stays CLEARING; upkeep queues it again
    });
  }

  // At startup: build the island if it changed, and finish anything a restart interrupted.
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
  }

  // ---- facts -----------------------------------------------------------------------------------
  function recordPlayer(fact) {
    playerFacts.save(fact);
  }

  function recordChallenge(fact) {
    challengeFacts.save(fact);
  }

  function recordTeam(fact) {
    rosters.save(normalizeRoster(fact));
  }

  // ---- gates -----------------------------------------------------------------------------------
  function gateView(playerId, gateId) {
    const expedition = findExpedition(gateId);
    const all = instances.all();
    const own = ownedBy(all, playerId);
    const teams = rosters.all();
    const joinable = all.filter(instance => instance.state === InstanceState.OPEN && instance.ownerId !== playerId
      && instance.expeditionId === gateId && mayJoin(instance, playerId, teams));
    const fact = playerFacts.get(playerId);
    return {
      gateId,
      expedition,
      active: Boolean(fact?.active),
      unlocked: unlockedFor(playerId, expedition),
      requirement: expedition ? unlockText(expedition) : 'This gate opens in a later update.',
      own: own ? { instance: own, progress: own.state === InstanceState.BUILDING ? builder.progressOf(keyOf(own.index)) : null, queued: builder.waitingAhead(keyOf(own.index)) } : null,
      joinable,
    };
  }

  function requireEntry(playerId, expedition) {
    const fact = playerFacts.get(playerId);
    checkMayEnter({ active: Boolean(fact?.active), unlocked: unlockedFor(playerId, expedition), expedition });
  }

  function start({ playerId, playerName, gateId }) {
    const expedition = findExpedition(gateId);
    if (!expedition) {
      throw new DomainError('no_expedition', 'This gate opens in a later update.');
    }
    requireEntry(playerId, expedition);
    const now = time.now();
    const instance = openInstance(instances.all(), { expeditionId: gateId, ownerId: playerId, ownerName: playerName, seed: deriveSeed(playerId, gateId, now) >>> 0, now });
    instances.save(instance);
    queueBuild(instance);
    return instance;
  }

  // From the server console, for testing a build with nobody online: no unlock needed, one at a
  // time, cleared like any other once empty (or at once with endForOperator).
  const OPERATOR = 'operator';
  function startForOperator(gateId) {
    if (!findExpedition(gateId)) {
      throw new DomainError('no_expedition', `No expedition named ${gateId}.`);
    }
    const now = time.now();
    const instance = openInstance(instances.all(), { expeditionId: gateId, ownerId: OPERATOR, ownerName: 'Operator', seed: deriveSeed(OPERATOR, gateId, now) >>> 0, now });
    instances.save(instance);
    queueBuild(instance);
    return instance;
  }

  function endForOperator() {
    return end({ playerId: OPERATOR, presence: [] });
  }

  // Into an open instance through its gate. Returns where to put the player.
  function enter({ playerId, index, onGround }) {
    checkMayTrip({ onGround });
    const instance = instances.get(index);
    if (!instance || instance.state !== InstanceState.OPEN) {
      throw new DomainError('not_ready', 'That expedition is not ready.');
    }
    if (!mayJoin(instance, playerId, rosters.all())) {
      throw new DomainError('not_party', 'That expedition belongs to another team.');
    }
    requireEntry(playerId, findExpedition(instance.expeditionId));
    savePoint(normalizeReturnPoint({ ...pointOf(playerId), gateId: instance.expeditionId, index }));
    instances.save(noteOccupancy(unpark(instance, playerId), { occupied: true, now: time.now() }));
    return { arrival: layoutOf(instance).arrival, instance };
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

  // The owner ends their expedition early. Only when nobody is inside it.
  function end({ playerId, presence }) {
    const own = ownedBy(instances.all(), playerId);
    if (!own) {
      throw new DomainError('none_open', 'You have no expedition going.');
    }
    if (presence.some(entry => instanceIndexAt(entry.position, entry.dimensionId) === own.index)) {
      throw new DomainError('occupied', 'Someone is still inside your expedition.');
    }
    if (own.state !== InstanceState.OPEN) {
      throw new DomainError('not_ready', 'Your expedition is still being built.');
    }
    queueClear(startClearing(own));
    return own;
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
    const own = ownedBy(instances.all(), playerId);
    return {
      onIsland: isOnIsland(position, dimensionId),
      inside: inside ? { instance: inside, expedition: findExpedition(inside.expeditionId) } : null,
      canReturn: Boolean(pointOf(playerId).location),
      own: own ? { instance: own, expedition: findExpedition(own.expeditionId), progress: own.state === InstanceState.BUILDING ? builder.progressOf(keyOf(own.index)) : null } : null,
      gates: blueprintGates(playerId),
    };
  }

  function blueprintGates(playerId) {
    return [...EXPEDITIONS].sort((a, b) => GATE_ORDER.indexOf(a.id) - GATE_ORDER.indexOf(b.id))
      .map(expedition => ({ expedition, unlocked: unlockedFor(playerId, expedition), requirement: unlockText(expedition) }));
  }

  // ---- upkeep ----------------------------------------------------------------------------------
  // presence: [{ playerId, position, dimensionId }] for online players. Clears what is due.
  function upkeep(presence) {
    const now = time.now();
    const occupied = new Set(presence.map(entry => instanceIndexAt(entry.position, entry.dimensionId)).filter(index => index !== null));
    const cleared = [];
    for (const instance of instances.all()) {
      if (instance.state === InstanceState.CLEARING) {
        enqueueClear(instance); // picks up a clearing that failed
        continue;
      }
      if (instance.state !== InstanceState.OPEN) {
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

  // Who is inside which open instance right now, with that expedition's monster rule.
  function mobTargets(presence) {
    const targets = new Map();
    for (const entry of presence) {
      const index = instanceIndexAt(entry.position, entry.dimensionId);
      const instance = index === null ? null : instances.get(index);
      const rule = instance?.state === InstanceState.OPEN ? mobRuleFor(instance.expeditionId) : null;
      if (rule && !targets.has(index)) {
        targets.set(index, { index, rule, anchors: layoutOf(instance).anchors });
      }
    }
    return [...targets.values()];
  }

  function playerLeft({ playerId, position, dimensionId }) {
    const index = instanceIndexAt(position, dimensionId);
    const instance = index === null ? null : instances.get(index);
    if (instance?.state === InstanceState.OPEN) {
      instances.save(park(instance, playerId, time.now()));
    }
  }

  // A player who logged out inside an instance that is gone (or not theirs) goes to its gate, or
  // the island's middle. Returns where to move them, or null to leave them be.
  function playerRejoined({ playerId, position, dimensionId }) {
    const index = instanceIndexAt(position, dimensionId);
    if (index === null) {
      return null;
    }
    const instance = instances.get(index);
    if (instance?.state === InstanceState.OPEN && mayJoin(instance, playerId, rosters.all())) {
      instances.save(unpark(instance, playerId));
      return null;
    }
    const point = pointOf(playerId);
    savePoint(normalizeReturnPoint({ ...point, gateId: null, index: null }));
    const gateId = instance?.expeditionId ?? point.gateId;
    return gateId ? gateLayout(gateId).returnSpot : ISLAND_ARRIVAL;
  }

  // A death ends any trip: the player respawns at home (or starts a new Hardcore run).
  function playerDied(playerId) {
    returnPoints.remove(playerId);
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
  function removesMob({ isMob, isMonster, ours, cause, position, dimensionId }) {
    const instance = instanceAt(position, dimensionId);
    return Boolean(instance) && removesSpawnedMob(findExpedition(instance.expeditionId), { isMob, isMonster, ours, cause });
  }

  return Object.freeze({
    resume, startForOperator, endForOperator, recordPlayer, recordChallenge, recordTeam, gateView, gateAt, start, enter, leave, isOnExit, end,
    travel, returnBack, statusOf, upkeep, mobTargets, playerLeft, playerRejoined, playerDied, portalOf, instanceAt,
    isExitArch, removesMob,
  });
}
