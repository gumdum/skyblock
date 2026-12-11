#!/usr/bin/env node
// One step of the island download exporter's list, by the game's own rules
// (domain/island-export/download-registry.js). The exporter (skyblock_downloads.py) calls it.
//
// Reads JSON on stdin:
//   { "registry": <the saved list>, "now": <ms>,
//     "reports": [<island_download / island_download_cancel lines, the code replaced by codeSha256>],
//     "results": [{ "codeSha256", "file": { name, bytes, sha256 } | null, "failure": <reason> | null }],
//     "snapshots": [{ "id", "takenAt" }] }
// and prints
//   { "registry", "deleteFiles": [<file names no longer wanted>],
//     "build": { "entry", "snapshot": { id, takenAt } } | null, "document": <the v1 document> }
import { readFileSync } from 'node:fs';
import {
  FailureReason, applyReport, emptyRegistry, expire, nextToBuild, normalizeRegistry, publishedDocument, settleBuild, snapshotForDay,
} from '../../../domain/island-export/download-registry.js';

const input = JSON.parse(readFileSync(0, 'utf8'));
const now = Number(input.now);
let registry = input.registry ? normalizeRegistry(input.registry) : emptyRegistry();
const deleteFiles = [];
const dropFilesOf = entries => entries.forEach(entry => entry.file && deleteFiles.push(entry.file.name));

for (const result of input.results ?? []) {
  const settled = settleBuild(registry, result.codeSha256, { file: result.file ?? null, failure: result.failure ?? null });
  registry = settled.registry;
  if (settled.orphan && result.file?.name) {
    deleteFiles.push(result.file.name);
  }
}
for (const report of input.reports ?? []) {
  const applied = applyReport(registry, report, now);
  registry = applied.registry;
  dropFilesOf(applied.removed);
}
const expired = expire(registry, now);
registry = expired.registry;
dropFilesOf(expired.removed);

let build = null;
for (let entry = nextToBuild(registry); entry; entry = nextToBuild(registry)) {
  const snapshot = snapshotForDay(input.snapshots ?? [], entry.day);
  if (snapshot) {
    build = { entry, snapshot };
    break;
  }
  registry = settleBuild(registry, entry.codeSha256, { failure: FailureReason.SNAPSHOT_MISSING }).registry;
}

process.stdout.write(`${JSON.stringify({ registry, deleteFiles, build, document: publishedDocument(registry, now) })}\n`);
