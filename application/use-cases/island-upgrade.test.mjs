import test from 'node:test';
import assert from 'node:assert/strict';

import { createIslandUpgrade } from './island-upgrade/island-upgrade.js';
import { blueprintOf } from '../services/archipelago-geometry.js';
import { IslandStatus, isComplete, normalizeArchipelago, retire } from '../../domain/ownership/archipelago.js';
import { layoutArchipelago } from '../../domain/islands/archipelago-layout.js';
import { normalizeTouchedArea } from '../../domain/island-reset/touched-area.js';
import { chunkKey, chunkOf } from '../../domain/island-reset/purge-plan.js';
import { newProfile, startRun } from '../../domain/players/player-profile.js';
import { PlayMode } from '../../domain/players/play-mode.js';

// Two live runs that began before layout 4, every island built, and one ended Hardcore run.
function world() {
  const profiles = new Map();
  const archipelagos = new Map();
  const touched = new Map();
  const run = ({ slot, playerId, name, layout, mode, retired = false }) => {
    profiles.set(playerId, startRun(newProfile({ playerId, name }), { slot, mode, day: 1 }));
    const islands = layoutArchipelago(slot * 101, layout).map(island => ({ id: island.id, status: IslandStatus.BUILT, progress: 0 }));
    const archipelago = normalizeArchipelago({ slot, ownerId: playerId, ownerName: name, seed: slot * 101, layout, createdDay: 1, retired: false, islands });
    archipelagos.set(slot, retired ? retire(archipelago, 1) : archipelago);
  };
  run({ slot: 3, playerId: 'drizzle', name: 'IWCDrizille', layout: 2, mode: PlayMode.HARDCORE });
  run({ slot: 5, playerId: 'gumdum', name: 'Gumdum1975', layout: 3, mode: PlayMode.SURVIVAL });
  run({ slot: 6, playerId: 'gone', name: 'Gone', layout: 3, mode: PlayMode.HARDCORE, retired: true });
  const ports = {
    profiles: { get: id => profiles.get(id) ?? null, save: profile => profiles.set(profile.playerId, profile) },
    archipelagos: {
      get: slot => archipelagos.get(slot) ?? null,
      save: archipelago => archipelagos.set(archipelago.slot, archipelago),
      listUnfinished: () => [...archipelagos.values()].filter(archipelago => !archipelago.retired && !isComplete(archipelago)),
      all: () => [...archipelagos.values()],
    },
    touchedAreas: { get: slot => touched.get(slot) ?? null, save: area => touched.set(area.slot, area) },
  };
  return { ports, archipelagos, touched, upgrade: createIslandUpgrade(ports, { blueprintOf }) };
}

test('a dry run says which islands a run lacks and where they go, and changes nothing', () => {
  const { upgrade, archipelagos } = world();
  const before = archipelagos.get(3);
  const planned = upgrade.plan('iwcdrizille');
  assert.equal(planned.name, 'IWCDrizille');
  assert.deepEqual([planned.slot, planned.from, planned.to], [3, 2, 4]);
  assert.deepEqual(planned.islands.map(island => island.id).sort(), ['dappled_forest', 'ice_caves', 'pale_garden']);
  assert.ok(planned.islands.every(island => island.clashes.length === 0 && island.bounds.min.x < island.bounds.max.x));
  assert.equal(archipelagos.get(3), before, 'nothing saved');
});

test('apply adds the missing islands as pending, so the build worker builds them', () => {
  const { upgrade, archipelagos, ports } = world();
  const applied = upgrade.apply('Gumdum1975');
  assert.deepEqual(applied.islands.map(island => island.id).sort(), ['dappled_forest', 'pale_garden']);
  const after = archipelagos.get(5);
  assert.equal(after.layout, 4);
  assert.deepEqual(after.islands.filter(island => island.status === IslandStatus.PENDING).map(island => island.id).sort(), ['dappled_forest', 'pale_garden']);
  assert.deepEqual(ports.archipelagos.listUnfinished().map(archipelago => archipelago.slot), [5]);
  assert.deepEqual(upgrade.plan('Gumdum1975').islands, [], 'a second time adds nothing');
});

test('no upgrade for an ended run, an unknown name, or a new island that would land on player work', () => {
  const { upgrade, archipelagos, touched } = world();
  assert.throws(() => upgrade.plan('Gone'), /No single live run/);
  assert.throws(() => upgrade.plan('Nobody'), /No single live run/);
  const [pale] = upgrade.plan('Gumdum1975').islands.filter(island => island.id === 'pale_garden');
  const where = pale.spawn;
  touched.set(5, normalizeTouchedArea({ slot: 5, chunks: [chunkKey(chunkOf(where.x), chunkOf(where.z))] }));
  const before = archipelagos.get(5);
  assert.deepEqual(upgrade.plan('Gumdum1975').islands.find(island => island.id === 'pale_garden').clashes, [chunkKey(chunkOf(where.x), chunkOf(where.z))]);
  assert.throws(() => upgrade.apply('Gumdum1975'), /pale_garden would land where the player has built/);
  assert.equal(archipelagos.get(5), before, 'nothing saved');
});
