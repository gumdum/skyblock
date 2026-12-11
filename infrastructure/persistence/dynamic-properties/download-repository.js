// The island downloads add-on's saved records, one per player: the codes made in the last day.
// Kept apart from the shared companion repositories so the other add-ons do not ship these rules.
import { keyedRepository } from './companion-repositories.js';
import { normalizeDownloadRecord } from '../../../domain/island-export/download-request.js';

const DOWNLOAD_PREFIX = 'gsb_downloads:record:';

export const createDownloadRecordRepository = (store, log) => keyedRepository(store, DOWNLOAD_PREFIX, record => record.playerId, normalizeDownloadRecord, log);
