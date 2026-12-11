#!/usr/bin/env node
// Says which daily snapshots are past the week, using the game's own rule
// (domain/island-export/export-plan.js snapshotsExpired), for skyblock_snapshot.py.
//
// Reads JSON on stdin: { "now": <ms>, "snapshots": [{ "id": "...", "takenAt": <ms> }] }
// and prints the ids to delete as a JSON array.
import { readFileSync } from 'node:fs';
import { snapshotsExpired } from '../../../domain/island-export/export-plan.js';

const input = JSON.parse(readFileSync(0, 'utf8'));
if (!Number.isFinite(input.now)) throw new Error('now must be a time in ms');
const ids = snapshotsExpired(input.snapshots ?? [], input.now).map(snapshot => snapshot.id);
process.stdout.write(`${JSON.stringify(ids)}\n`);
