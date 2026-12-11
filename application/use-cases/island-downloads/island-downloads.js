// Island download use cases: what a player may pick, making a code, and withdrawing it. Each code
// is written to the server log as an `island_download` report line, which the server's exporter
// reads to know which islands, mode, and night a code stands for; a replaced or withdrawn code is
// reported as `island_download_cancel`. The Herald posts neither.
import {
  CODE_LENGTH, codeFrom, codesLeftToday, cancelDownload, downloadChoices, emptyDownloadRecord, liveRequest, requestDownload, snapshotNights,
} from '../../../domain/island-export/download-request.js';
import { downloadModes } from '../../../domain/island-export/export-plan.js';
import { requireIslandDownloadPorts } from '../../ports/island-download-ports.js';

export const DOWNLOAD_EVENT = 'island_download';
export const DOWNLOAD_CANCEL_EVENT = 'island_download_cancel';

export function createIslandDownloads(ports) {
  const { downloadRecords, teamFacts, playerFacts, random, time, reporter } = requireIslandDownloadPorts(ports);

  const recordOf = playerId => downloadRecords.get(playerId) ?? emptyDownloadRecord(playerId);
  const choicesOf = player => downloadChoices({ playerId: player.id, playerName: player.name, teams: teamFacts.all() });

  function reportCancel(player, request, at) {
    reporter.report({ event: DOWNLOAD_CANCEL_EVENT, code: request.code, requesterId: player.id, at });
  }

  // Everything the page shows: whose islands, the modes (starting on the one the player plays),
  // the nights, the code in force, and how many more codes may be made today.
  function status(player) {
    const now = time.now();
    const record = recordOf(player.id);
    return Object.freeze({
      choices: choicesOf(player),
      modes: downloadModes(playerFacts.get(player.id)?.mode),
      nights: snapshotNights(now),
      live: liveRequest(record, now),
      codesLeft: codesLeftToday(record, now),
      now,
    });
  }

  function request(player, { ownerId, mode, day }) {
    const now = time.now();
    const code = codeFrom(Array.from({ length: CODE_LENGTH }, () => random.next()));
    const result = requestDownload(recordOf(player.id), { ownerId, mode, day, code, now, choices: choicesOf(player) });
    downloadRecords.save(result.record);
    if (result.replaced) {
      reportCancel(player, result.replaced, now);
    }
    const made = result.request;
    reporter.report({
      event: DOWNLOAD_EVENT,
      code: made.code,
      requesterId: player.id,
      requesterName: player.name,
      ownerId: made.ownerId,
      ownerName: made.ownerName,
      mode: made.mode,
      day: made.day,
      createdAt: made.createdAt,
      expiresAt: made.expiresAt,
    });
    return made;
  }

  function cancel(player) {
    const now = time.now();
    const result = cancelDownload(recordOf(player.id), now);
    if (result.cancelled) {
      downloadRecords.save(result.record);
      reportCancel(player, result.cancelled, now);
    }
    return result.cancelled;
  }

  return Object.freeze({
    status,
    request,
    cancel,
    recordTeam: fact => teamFacts.save(fact),
    recordPlayer: fact => playerFacts.save(fact),
  });
}
