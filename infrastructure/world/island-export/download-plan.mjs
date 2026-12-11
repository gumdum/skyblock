#!/usr/bin/env node
// The plan for one island download code, by the game's own rules: which run of the owner's a
// nightly copy holds (export-plan.js runAt), their expedition copies from that life, and the
// download plan (exportPlan). The exporter (skyblock_downloads.py) calls it.
//
// Reads JSON on stdin:
//   { "properties": { <saved add-on value name>: <its JSON text>, ... }   (island_export.py facts),
//     "ownerId": "<whose islands>", "mode": "survival" | "hardcore", "takenAt": <the copy's ms>,
//     "nether": <island_export.py nether> }
// and prints { "plan": <the plan> } or { "missing": "owner" } when the copy holds no islands of theirs.
import { readFileSync } from 'node:fs';
import { normalizeArchipelago } from '../../../domain/ownership/archipelago.js';
import { normalizeInstance } from '../../../domain/expeditions/instance-pool.js';
import { copiesForExport, exportPlan, runAt } from '../../../domain/island-export/export-plan.js';
import { homeSpawnOf } from '../../../application/services/archipelago-geometry.js';

const ARCHIPELAGO_PREFIX = 'skyblock:arch:';
const INSTANCE_PREFIX = 'gsb_expeditions:instance:';
const EXPLORER_PREFIX = 'gsb_expeditions:explorer:';

const input = JSON.parse(readFileSync(0, 'utf8'));
const properties = input.properties ?? {};
const ownerId = String(input.ownerId ?? '');

function recordsUnder(prefix, normalize) {
  const records = [];
  for (const [name, text] of Object.entries(properties)) {
    if (!name.startsWith(prefix)) {
      continue;
    }
    try {
      records.push(normalize(JSON.parse(text)));
    } catch {
      // A damaged record is skipped, as the game skips it.
    }
  }
  return records;
}

const archipelago = runAt(recordsUnder(ARCHIPELAGO_PREFIX, normalizeArchipelago), ownerId, Number(input.takenAt));
if (!archipelago) {
  process.stdout.write(`${JSON.stringify({ missing: 'owner' })}\n`);
} else {
  let life = 0;
  try {
    const explorer = JSON.parse(properties[`${EXPLORER_PREFIX}${ownerId}`] ?? 'null');
    life = Number.isInteger(explorer?.life) ? explorer.life : 0;
  } catch {
    life = 0;
  }
  const copies = copiesForExport(recordsUnder(INSTANCE_PREFIX, normalizeInstance), { ownerId, life });
  const plan = exportPlan({ slot: archipelago.slot, spawn: homeSpawnOf(archipelago), copies, mode: input.mode, nether: input.nether ?? {} });
  process.stdout.write(`${JSON.stringify({ plan })}\n`);
}
