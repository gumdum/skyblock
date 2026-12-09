// Main's part of the score sheets: each profile as the website shows it, when each player was last
// on the server, and the operator's tool for a best Hardcore run from before the game kept it.
import { mainSheet } from '../../../domain/player-sheets/main-sheet.js';
import { SheetPart } from '../../../domain/player-sheets/sheet.js';
import { withBestHardcoreDays, withLastSeen } from '../../../domain/players/player-profile.js';
import { DomainError } from '../../../domain/shared/errors/domain-error.js';
import { requirePorts } from '../../ports/ports.js';
import { createSheetPublisher } from './sheet-publisher.js';

// Players the operator's build tests make are never on the website.
const isTestPlayer = playerId => String(playerId).startsWith('operator-test-');

export function createMainSheets(ports) {
  requirePorts(ports, ['profiles', 'reporter', 'time']);
  const { profiles, time } = ports;
  const publisher = createSheetPublisher(ports, {
    part: SheetPart.MAIN,
    sheetOf: (playerId, live) => (isTestPlayer(playerId) ? null : mainSheet(profiles.get(playerId), live)),
    knownIds: () => (profiles.ids?.() ?? []).filter(playerId => !isTestPlayer(playerId)),
  });

  function seen(playerId) {
    const profile = profiles.get(playerId);
    if (profile) {
      profiles.save(withLastSeen(profile, time.now()));
    }
  }

  // Operator: name|days. Only raises or lowers the record; the current run still counts on top.
  function setBestHardcore({ name, days }) {
    const wanted = String(name ?? '').trim().toLowerCase();
    const matches = (profiles.ids?.() ?? []).map(playerId => profiles.get(playerId)).filter(profile => profile?.name.toLowerCase() === wanted);
    if (!wanted || matches.length !== 1) {
      throw new DomainError('unknown_player', `No single player named ${name}.`);
    }
    const updated = withBestHardcoreDays(matches[0], days);
    profiles.save(updated);
    return { playerId: updated.playerId, name: updated.name, bestHardcoreDays: updated.bestHardcoreDays };
  }

  return Object.freeze({ ...publisher, seen, setBestHardcore });
}
