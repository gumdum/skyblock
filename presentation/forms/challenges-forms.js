// The Challenges page in the Gumdum Realm Book: the daily reward, the four tiers, and each tier's
// challenges. Tapping a challenge tries to complete it.
import { ChallengeKind, UNLOCK_AFTER, previousTier, tierOf } from '../../domain/challenges/challenge-catalog.js';
import { itemIcon } from './item-icons.js';

export const CHALLENGES_BRAND = '§6[Challenges]§r';
export const sayChallenges = text => `${CHALLENGES_BRAND} ${text}`;

const TIER_ICONS = Object.freeze({
  sprout: 'textures/items/wood_pickaxe',
  settler: 'textures/items/stone_pickaxe',
  builder: 'textures/items/iron_pickaxe',
  master: 'textures/items/diamond_pickaxe',
});
const DAILY_ICON = 'textures/items/cake';

const SMALL_WORDS = new Set(['and', 'of', 'on', 'the']);

// 'minecraft:flint_and_steel' -> 'Flint and Steel'
export function itemLabel(id) {
  return String(id).replace(/^minecraft:/, '').split('_')
    .map((word, index) => (index && SMALL_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

// [{item: 'minecraft:bone_meal', count: 8}] -> 'Bone Meal ×8'
export function rewardText(rewards) {
  return rewards.map(({ item, count }) => `${itemLabel(item)} ×${count}`).join(', ');
}

function challengeLabel({ challenge, done, progress }) {
  // Like a villager trade: what you bring = what you get (its picture is the button's icon).
  const reward = `§8${challenge.what} = ${rewardText(challenge.rewards)}`;
  if (done) {
    return `§l§2${challenge.title}§r §2Done\n${reward}`;
  }
  if (challenge.kind === ChallengeKind.BUILD) {
    return `§l${challenge.title}§r §8Build\n${reward}`;
  }
  if (progress.met) {
    return `§l${challenge.title}§r §aReady!\n${reward}`;
  }
  return `§l${challenge.title}§r §7(${progress.have ?? 0}/${progress.need})\n${reward}`;
}

export function createChallengesForms({ ui, forms, system, world, challenges, module }) {
  const { ActionFormData } = ui;
  const later = fn => system.run(fn);
  const say = sayChallenges;

  async function showButtons(player, title, body, buttons) {
    const response = await forms.show(player, () => {
      const form = new ActionFormData().title(title).body(body).divider();
      for (const button of buttons) {
        if (button.icon) {
          form.button(button.label, button.icon);
        } else {
          form.button(button.label);
        }
      }
      return form;
    });
    if (response && !response.canceled) {
      buttons[response.selection] && later(buttons[response.selection].run);
    }
  }

  function attempt(player, action) {
    try {
      return action();
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  async function open(player) {
    const view = challenges.overview(player.id);
    const daily = view.daily;
    const dailyButton = daily.available
      ? { label: `§lDaily Reward§r §aReady!\n§8Day ${daily.nextStreak}: ${rewardText(daily.rewards)}`, icon: DAILY_ICON, run: () => claimDaily(player) }
      : { label: `§lDaily Reward§r\n§8Claimed · back tomorrow for day ${daily.nextStreak + 1}`, icon: DAILY_ICON, run: () => claimDaily(player) };
    const tierButtons = view.tiers.map(({ tier, open: isOpen, done, total }) => ({
      label: isOpen
        ? `§l${tier.name}§r §7(${done}/${total})\n§8Tier ${tier.number}`
        : `§l§8${tier.name}§r §8Locked\n§8Finish ${UNLOCK_AFTER} ${previousTier(tier.id).name} challenges`,
      icon: TIER_ICONS[tier.id],
      run: () => openTier(player, tier.id),
    }));
    const body = [
      `§7Done this run  §f${view.done}§8/§f${view.total}`,
      `§7Daily streak  §f${daily.streak} ${daily.streak === 1 ? 'day' : 'days'}`,
      ...(view.hasIsland ? [] : ['', '§cStart your island first: pick Survival or Hardcore.']),
      '',
      '§8Collect and craft: have the items in your inventory (you keep them).',
      '§8Build: stand next to what you placed on your own islands.',
    ].join('\n');
    await showButtons(player, '§l§6Challenges', body, [dailyButton, ...tierButtons, { label: 'Back', run: () => module.backToBook(player) }]);
  }

  function claimDaily(player) {
    const result = attempt(player, () => challenges.claimDaily(player.id));
    if (result) {
      player.sendMessage(say(`§aDay ${result.streak} reward: §f${rewardText(result.rewards)}§a. Come back tomorrow to keep your streak going!`));
    }
    later(() => open(player));
  }

  async function openTier(player, tierId) {
    const tier = tierOf(tierId);
    const view = challenges.tierView(player.id, tierId);
    if (!view.open) {
      player.sendMessage(say(`§7Finish ${UNLOCK_AFTER} ${previousTier(tierId).name} challenges to open ${tier.name}.`));
      later(() => open(player));
      return;
    }
    const buttons = [
      ...view.challenges.map(entry => ({
        label: challengeLabel(entry),
        icon: itemIcon(entry.challenge.rewards[0]?.item),
        run: () => complete(player, tierId, entry),
      })),
      { label: 'Back', run: () => open(player) },
    ];
    const done = view.challenges.filter(entry => entry.done).length;
    await showButtons(player, `§l§6${tier.name}`, `§7Tier ${tier.number}  §f${done}§8/§f${view.challenges.length} §7done\n§8Tap a challenge to complete it.`, buttons);
  }

  function complete(player, tierId, entry) {
    if (entry.done) {
      player.sendMessage(say(`§7You already finished ${entry.challenge.title}.`));
    } else {
      const result = attempt(player, () => challenges.complete(player.id, entry.challenge.id));
      if (result) {
        player.sendMessage(say(`§aChallenge complete: §f${result.challenge.title}§a! You got §f${rewardText(result.rewards)}§a.`));
        if (result.challenge.tier === 'master') {
          world.sendMessage(say(`§f${player.name} §7finished the Master challenge §6${result.challenge.title}§7!`));
        }
      }
    }
    later(() => openTier(player, tierId));
  }

  return Object.freeze({ open });
}
