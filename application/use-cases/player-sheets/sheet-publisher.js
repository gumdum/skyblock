// Reports one add-on's part of players' score sheets as report lines for the Skyblock Herald, which
// joins the parts and writes the website's players file (see domain/player-sheets/sheet.js).
//
//   part       the add-on's part (SheetPart)
//   sheetOf    (playerId, live) -> the part's fields, or null; `live` is what the add-on read from
//              the player while they were on the server (only main uses it)
//   knownIds   () -> every player the add-on keeps a record for (the startup sweep)
import { sheetReport } from '../../../domain/player-sheets/sheet.js';
import { requirePorts } from '../../ports/ports.js';

export function createSheetPublisher(ports, { part, sheetOf, knownIds }) {
  requirePorts(ports, ['reporter']);
  const { reporter } = ports;
  return Object.freeze({
    part,
    report(playerId, live = null) {
      const report = sheetReport(part, playerId, sheetOf(playerId, live));
      if (report) {
        reporter.report(report);
      }
      return report !== null;
    },
    knownIds: () => [...new Set(knownIds().map(String))],
  });
}
