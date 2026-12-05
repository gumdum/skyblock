import test from 'node:test';
import assert from 'node:assert/strict';

import { CHALLENGES } from '../../domain/challenges/challenge-catalog.js';
import { itemIcon } from './item-icons.js';
import { createChallengesForms } from './challenges-forms.js';

test('every challenge reward has a picture for its button', () => {
  for (const challenge of CHALLENGES) {
    for (const { item } of challenge.rewards) {
      assert.match(itemIcon(item) ?? '', /^textures\/(items|blocks)\/[a-z_]+$/, `${challenge.id}: ${item}`);
    }
  }
});

test('a tier page reads like trades: what you bring = what you get, with its picture', async () => {
  const shown = [];
  class ActionFormData {
    constructor() { this.buttons = []; }
    title() { return this; }
    body() { return this; }
    divider() { return this; }
    button(label, icon) { this.buttons.push({ label, icon }); return this; }
  }
  const tierChallenges = CHALLENGES.filter(entry => entry.tier === 'sprout').slice(0, 2);
  const forms = createChallengesForms({
    ui: { ActionFormData },
    // The Challenges page first (tap Sprout, after the daily reward), then the Sprout page.
    forms: { show: async (player, build) => { shown.push(build()); return shown.length === 1 ? { selection: 1 } : { canceled: true }; } },
    system: { run: fn => fn() },
    world: {},
    challenges: {
      overview: () => ({
        done: 0, total: 8, hasIsland: true,
        daily: { available: false, streak: 0, nextStreak: 1, rewards: [] },
        tiers: [{ tier: { id: 'sprout', name: 'Sprout', number: 1 }, open: true, done: 0, total: 8 }],
      }),
      tierView: () => ({ open: true, rank: { ranked: false, finished: false, done: 0, total: 8, cost: 10, affordable: true, ready: false }, challenges: tierChallenges.map(challenge => ({ challenge, done: false, progress: { met: false, have: 0, need: 1 } })) }),
    },
    module: {},
  });
  await forms.open({ id: 'p', sendMessage: () => {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(shown.length, 2, 'the Sprout page opened');
  const [rank, first] = shown[1].buttons;
  assert.match(rank.label, /Rank Up.*10 levels\n.*Finish all 8 first \(0\/8\)/);
  assert.match(first.label, /16 logs = Bone Meal ×8/);
  assert.doesNotMatch(first.label, /→/);
  assert.equal(first.icon, 'textures/items/dye_powder_white');
  assert.equal(shown[1].buttons.at(-1).label, 'Back');
});
