// Score sheets for the gumdum.com Skyblock pages (Gumdum, 2026-12-09). Bedrock keeps each add-on's
// saved data private, so every add-on reports its own part of a player's sheet as a report line:
//
//   GUMDUM_SKYBLOCK_REPORT v=1 {"event":"sheet","part":"challenges","id":"-4294967295",...}
//
// The Skyblock Herald joins the parts by player id, adds who is online and when each player was
// last seen, and writes the players file the website reads (contract skyblock-players-v1). Field
// names inside a part are the contract's own. The id is Bedrock's player id in this world, which
// never leaves the server log: the file names players only by gamertag.

export const SHEET_EVENT = 'sheet';

export const SheetPart = Object.freeze({
  MAIN: 'main',
  CHALLENGES: 'challenges',
  ACHIEVEMENTS: 'achievements',
  GENERATOR: 'generator',
  TEAM: 'team',
});

// One report for one part of one player's sheet, or null when there is nothing to say.
export function sheetReport(part, playerId, fields) {
  const id = String(playerId ?? '').trim();
  if (!id || !fields || typeof fields !== 'object') {
    return null;
  }
  return { event: SHEET_EVENT, part, id, ...fields };
}
