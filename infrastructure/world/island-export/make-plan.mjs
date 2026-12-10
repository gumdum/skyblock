#!/usr/bin/env node
// Turns what a world's saved data says about a player into an island download plan, using the
// game's own rules (domain/island-export/export-plan.js) so the geometry is never copied.
//
// Reads JSON on stdin:
//   { "archipelago": <main's saved archipelago record>, "instances": [<expedition copy records>],
//     "ownerId": "<team owner id>", "life": <the owner's life the copies belong to>,
//     "mode": "survival" | "hardcore",
//     "nether": <island_export.py nether: { explored: [[x, z]], portals: [{ x, z }] }> }
// and prints the plan for island_export.py.
import { readFileSync } from 'node:fs';
import { normalizeArchipelago } from '../../../domain/ownership/archipelago.js';
import { normalizeInstance } from '../../../domain/expeditions/instance-pool.js';
import { copiesForExport, exportPlan } from '../../../domain/island-export/export-plan.js';
import { homeSpawnOf } from '../../../application/services/archipelago-geometry.js';

const input = JSON.parse(readFileSync(0, 'utf8'));
const archipelago = normalizeArchipelago(input.archipelago);
const instances = (input.instances ?? []).map(normalizeInstance);
const copies = copiesForExport(instances, { ownerId: String(input.ownerId), life: input.life });
const plan = exportPlan({ slot: archipelago.slot, spawn: homeSpawnOf(archipelago), copies, mode: input.mode, nether: input.nether ?? {} });
process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
