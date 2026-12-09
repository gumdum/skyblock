// Skyblock's own achievements (Gumdum, 2026-12-06): the island, the generator, the challenges,
// the expeditions, and the team, starting with the first sapling to fall.
import { ITEM_GROUPS, CHALLENGES } from '../challenges/challenge-catalog.js';
import { EXPEDITIONS } from '../expeditions/expedition-catalog.js';
import { Evidence, Medal, count, distinct, min, on } from './achievement-rules.js';

const { BRONZE, SILVER, GOLD } = Medal;

// Biome islands to reach for Adventuring Time: Minecraft asks for 17 biomes, Skyblock for 17 of
// its biome islands.
export const ADVENTURING_ISLANDS = 17;
export const BLOCKS_TO_PLACE = 1000;
export const MONSTERS_TO_KILL = 100;
export const CHALLENGES_TO_ACCEPT = 10;

const skyblock = (id, name, what, medal, rule, extra = {}) =>
  Object.freeze({ id, name, what, medal, group: 'skyblock', secret: extra.secret === true, rule, how: null });

const M = name => `minecraft:${name}`;
const rankUp = tier => on(Evidence.CHALLENGES, { ranks: [tier] });
const generatorTier = tier => on(Evidence.GENERATOR, { tier: min(tier) });

export const SKYBLOCK_ACHIEVEMENTS = Object.freeze([
  skyblock('something_to_grow_on', 'Something to Grow On', 'Your first sapling drops on your islands', BRONZE, on(Evidence.SAPLING_DROP)),
  skyblock('second_tree', 'Second Tree', 'Plant a sapling on your islands', BRONZE, on(Evidence.PLACE, { block: ITEM_GROUPS.saplings, own: true })),
  skyblock('cobble_together', 'Cobble Together', 'Your cobblestone generator makes its first block', BRONZE, on(Evidence.GENERATOR, { event: ['formed', 'ore'] })),
  skyblock('lucky_strike', 'Lucky Strike', 'Your generator makes its first ore', BRONZE, on(Evidence.GENERATOR, { event: 'ore' })),
  skyblock('copper_generator', 'Copper Generator', 'Upgrade your generator to Copper', SILVER, generatorTier(2)),
  skyblock('gilded_generator', 'Gilded Generator', 'Upgrade your generator to Gilded', SILVER, generatorTier(3)),
  skyblock('azure_generator', 'Azure Generator', 'Upgrade your generator to Azure', GOLD, generatorTier(4)),
  skyblock('gem_generator', 'Gem Generator', 'Upgrade your generator to Gem', GOLD, generatorTier(5)),
  skyblock('harvest_moon', 'Harvest Moon', 'Harvest a fully grown crop on your islands', BRONZE, on(Evidence.BREAK, { grown: true, own: true })),
  skyblock('barnyard', 'Barnyard', 'Breed an animal on your islands', BRONZE, on(Evidence.BORN, { own: true })),
  skyblock('breaking_new_ground', 'Breaking New Ground', `Place ${BLOCKS_TO_PLACE.toLocaleString('en-US')} blocks on your islands`, SILVER, count(Evidence.PLACE, { own: true }, BLOCKS_TO_PLACE)),
  skyblock('mob_farmer', 'Mob Farmer', `Kill ${MONSTERS_TO_KILL} monsters`, SILVER, count(Evidence.KILL, { monster: true }, MONSTERS_TO_KILL)),
  skyblock('adventuring_time', 'Adventuring Time', `Reach ${ADVENTURING_ISLANDS} biome islands in one run`, SILVER, on(Evidence.MILESTONES, { islands: min(ADVENTURING_ISLANDS) })),
  skyblock('sprout', 'Sprout', 'Rank Up the Sprout tier', BRONZE, rankUp('sprout')),
  skyblock('settler', 'Settler', 'Rank Up the Settler tier', SILVER, rankUp('settler')),
  skyblock('builder', 'Builder', 'Rank Up the Builder tier', SILVER, rankUp('builder')),
  skyblock('master', 'Master', 'Rank Up the Master tier', GOLD, rankUp('master')),
  skyblock('challenge_accepted', 'Challenge Accepted', `Finish ${CHALLENGES_TO_ACCEPT} challenges in one run`, BRONZE, on(Evidence.CHALLENGES, { completed: min(CHALLENGES_TO_ACCEPT) })),
  skyblock('completionist', 'Completionist', `Finish all ${CHALLENGES.length} challenges in one run`, GOLD, on(Evidence.CHALLENGES, { completed: min(CHALLENGES.length) })),
  skyblock('iron_will', 'Iron Will', 'Rank Up the Master tier in Hardcore', GOLD, on(Evidence.CHALLENGES, { ranks: ['master'], mode: 'hardcore' })),
  skyblock('gatecrasher', 'Gatecrasher', 'Enter your first expedition', BRONZE, on(Evidence.EXPEDITION, { event: 'entered' })),
  skyblock('seen_it_all', 'Seen It All', `Enter all ${EXPEDITIONS.length} expeditions`, GOLD, distinct(Evidence.EXPEDITION, { event: 'entered' }, 'expeditionId', EXPEDITIONS.map(entry => entry.id))),
  skyblock('welcome_home', 'Welcome Home', 'Take a villager home from the Village', SILVER, on(Evidence.EXPEDITION, { event: 'villager' })),
  // One for every expedition the game's own achievements leave out (Gumdum, 2026-12-09: "do we
  // have at least one achievement per expedition? if not, we need to add one"). Each is something
  // every team's copy lets you do, read from what the add-on already sees.
  skyblock('crying_shame', 'Crying Shame', 'Carry crying obsidian', BRONZE, on(Evidence.LOOK, { items: [M('crying_obsidian')] })),
  skyblock('dungeon_crawler', 'Dungeon Crawler', 'Enter the Dungeon expedition', BRONZE, on(Evidence.EXPEDITION, { event: 'entered', expeditionId: 'dungeon' })),
  skyblock('shine_bright', 'Shine Bright', 'Carry an amethyst shard', BRONZE, on(Evidence.LOOK, { items: [M('amethyst_shard')] })),
  skyblock('unearthed', 'Unearthed', 'Brush suspicious gravel', BRONZE, on(Evidence.USE_ON, { block: [M('suspicious_gravel')], item: [M('brush')] })),
  skyblock('creepy_crawlies', 'Creepy Crawlies', 'Kill a cave spider', BRONZE, on(Evidence.KILL, { type: [M('cave_spider')] })),
  skyblock('defused', 'Defused', 'Break a block of TNT', SILVER, on(Evidence.BREAK, { block: [M('tnt')] })),
  skyblock('trip_hazard', 'Trip Hazard', 'Break a tripwire', SILVER, on(Evidence.BREAK, { block: [M('trip_wire')] })),
  skyblock('echoes_of_the_deep', 'Echoes of the Deep', 'Carry an echo shard', SILVER, on(Evidence.LOOK, { items: [M('echo_shard')] })),
  skyblock('better_together', 'Better Together', 'Join a team, or invite someone to yours', BRONZE, on(Evidence.TEAM)),
  skyblock('clean_slate', 'Clean Slate', 'Begin a fresh run after Start Over or a Hardcore death', BRONZE, on(Evidence.RUN, { run: min(2) }), { secret: true }),
  skyblock('into_the_void', 'Into the Void', 'Fall into the void', BRONZE, on(Evidence.DEATH, { cause: 'void' }), { secret: true }),
]);

// The achievements that belong to each expedition, Skyblock's own and Minecraft's: every
// expedition has at least one (a test keeps it so for any expedition added later).
export const EXPEDITION_ACHIEVEMENTS = Object.freeze({
  village: Object.freeze(['welcome_home']),
  ruined_portal: Object.freeze(['crying_shame']),
  dungeon: Object.freeze(['dungeon_crawler']),
  amethyst_geode: Object.freeze(['shine_bright']),
  camp: Object.freeze(['zombie_doctor']),
  trail_ruins: Object.freeze(['unearthed']),
  mineshaft: Object.freeze(['creepy_crawlies']),
  pillager_outpost: Object.freeze(['bad_feeling']),
  shipwreck: Object.freeze(['ahoy', 'me_gold']),
  desert_temple: Object.freeze(['defused']),
  jungle_temple: Object.freeze(['trip_hazard']),
  trial_chamber: Object.freeze(['revaulting']),
  monument: Object.freeze(['the_deep_end', 'dry_spell']),
  mansion: Object.freeze(['feeling_ill']),
  stronghold: Object.freeze(['the_end_question']),
  ancient_city: Object.freeze(['echoes_of_the_deep']),
});
