// The achievements add-on's saved records, one per player, for their current run.
import { keyedRepository } from './companion-repositories.js';
import { normalizeAchievementRecord } from '../../../domain/achievements/achievement-record.js';

const ACHIEVEMENT_PREFIX = 'gsb_achievements:record:';

export const createAchievementRecordRepository = (store, log) =>
  keyedRepository(store, ACHIEVEMENT_PREFIX, record => record.playerId, normalizeAchievementRecord, log);
