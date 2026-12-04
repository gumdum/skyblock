// The ore generators add-on's saved records, one per island owner.
import { keyedRepository } from './companion-repositories.js';
import { normalizeGeneratorRecord } from '../../../domain/generators/generator-record.js';

const GENERATOR_PREFIX = 'gsb_generators:record:';

export const createGeneratorRecordRepository = (store, log) => keyedRepository(store, GENERATOR_PREFIX, record => record.playerId, normalizeGeneratorRecord, log);
