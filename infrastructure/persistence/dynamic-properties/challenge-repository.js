// The challenges add-on's saved records, one per player. Kept apart from the shared companion
// repositories so the other add-ons do not ship the challenge rules.
import { keyedRepository } from './companion-repositories.js';
import { normalizeChallengeRecord } from '../../../domain/challenges/challenge-record.js';

const CHALLENGE_PREFIX = 'gsb_challenges:record:';

export const createChallengeRecordRepository = (store, log) => keyedRepository(store, CHALLENGE_PREFIX, record => record.playerId, normalizeChallengeRecord, log);
