// Saved data for the teams add-on: each owner's island settings (open or closed, warp, bans) and
// each player's team chat choice. Cached in memory, so the once-a-second visitor check never
// touches world storage.
import { keyedRepository } from './companion-repositories.js';
import { normalizeIslandSettings } from '../../../domain/teams/island-visits.js';

const SETTINGS_PREFIX = 'gsb_teams:island:';
const CHAT_PREFIX = 'gsb_teams:chat:';

function normalizeChatChoice(source) {
  const playerId = String(source?.playerId ?? '').trim();
  const ownerId = String(source?.ownerId ?? '').trim();
  return playerId && ownerId ? Object.freeze({ playerId, ownerId }) : null;
}

export const createIslandSettingsRepository = (store, log) => keyedRepository(store, SETTINGS_PREFIX, settings => settings.ownerId, normalizeIslandSettings, log);
export const createChatChoiceRepository = (store, log) => keyedRepository(store, CHAT_PREFIX, choice => choice.playerId, normalizeChatChoice, log);
