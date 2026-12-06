// The Achievements page in the Gumdum Realm Book: Skyblock's achievements, Minecraft's, and this
// run's milestones, each a list you can scroll. Also the chat lines when one is earned.
export const ACHIEVEMENTS_BRAND = '§6[Achievements]§r';
export const sayAchievements = text => `${ACHIEVEMENTS_BRAND} ${text}`;

const MEDAL_COLOURS = Object.freeze({ bronze: '§6', silver: '§7', gold: '§e' });
const MEDAL_NAMES = Object.freeze({ bronze: 'Bronze', silver: 'Silver', gold: 'Gold' });
const GROUP_ICONS = Object.freeze({ skyblock: 'textures/blocks/sapling_oak', minecraft: 'textures/blocks/grass_side_carried' });
const MILESTONE_ICON = 'textures/items/map_filled';
const EARNED_SOUND = 'random.levelup';

export const medalText = medal => `${MEDAL_COLOURS[medal] ?? '§f'}${MEDAL_NAMES[medal] ?? medal}§r`;

// Milliseconds since 1970 -> '2026-12-06' (UTC), or '' when unknown.
export function dateText(at) {
  return Number.isFinite(at) && at > 0 ? new Date(at).toISOString().slice(0, 10) : '';
}

export function entryLines(entry) {
  if (entry.earned) {
    const when = dateText(entry.earnedAt);
    return [`§a+ §l${entry.name}§r  ${medalText(entry.medal)}${when ? ` §8${when}` : ''}`, `   §7${entry.what}`];
  }
  const progress = entry.progress ? ` §7(${entry.progress.have.toLocaleString('en-US')}/${entry.progress.need.toLocaleString('en-US')})` : '';
  return [`§8- §f${entry.name}§r  ${medalText(entry.medal)} §8+${entry.xp} XP`, `   §8${entry.what}${progress}`];
}

// The chat line for an achievement just earned.
export function earnedLine(achievement, xp) {
  return sayAchievements(`§aAchievement earned: §f${achievement.name}§a! ${medalText(achievement.medal)} §a+${xp} XP`);
}

export function createAchievementsForms({ ui, forms, system, achievements, module }) {
  const { ActionFormData } = ui;
  const later = fn => system.run(fn);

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

  async function open(player) {
    const view = achievements.overview(player.id);
    const groupButtons = view.groups.map(group => ({
      label: `§l${group.name}§r §7(${group.earned}/${group.total})\n§8Tap to see them all`,
      icon: GROUP_ICONS[group.id],
      run: () => openGroup(player, group.id),
    }));
    const body = [
      `§7Earned  §f${view.earned}§8/§f${view.total}  §7Gold  §e${view.golds}`,
      `§7XP from achievements this run  §f${view.xpPaid}${view.xpOwed ? ` §8(+${view.xpOwed} when you are back online)` : ''}`,
      '',
      '§8Bronze gives 10 XP, Silver 25, Gold 50.',
      '§8Every new run (Start Over, or a Hardcore death) starts them over, XP and all. A Survival death keeps them.',
    ].join('\n');
    await showButtons(player, '§l§6Achievements', body, [
      ...groupButtons,
      { label: `§lMilestones§r §7(${view.milestones.length})\n§8This run`, icon: MILESTONE_ICON, run: () => openMilestones(player) },
      { label: 'Back', run: () => module.backToBook(player) },
    ]);
  }

  async function openGroup(player, groupId) {
    const group = achievements.overview(player.id).groups.find(entry => entry.id === groupId);
    if (!group) {
      later(() => open(player));
      return;
    }
    const earned = group.entries.filter(entry => entry.earned);
    const left = group.entries.filter(entry => !entry.earned);
    const lines = [`§7Earned §f${group.earned}§8/§f${group.total}`, ''];
    for (const entry of [...earned, ...left]) {
      lines.push(...entryLines(entry));
    }
    await showButtons(player, `§l§6${group.name}`, lines.join('\n'), [{ label: 'Back', run: () => open(player) }]);
  }

  async function openMilestones(player) {
    const { milestones } = achievements.overview(player.id);
    const body = milestones.length
      ? ['§7Milestones on this run (a new run starts them over):', '', ...milestones.map(entry => `§a+ §f${entry.title}`)].join('\n')
      : '§7No milestones on this run yet. Reach a biome island to earn your first.';
    await showButtons(player, '§l§6Milestones', body, [{ label: 'Back', run: () => open(player) }]);
  }

  return Object.freeze({ open });
}

// Tells a player what they earned (chat and a sound), and everyone about Gold.
export function createAnnouncements({ world, log, xpOf }) {
  const playerById = playerId => world.getPlayers().find(player => player.id === playerId) ?? null;
  return Object.freeze({
    earned(playerId, earned) {
      const player = playerById(playerId);
      if (!player) {
        return;
      }
      for (const achievement of earned) {
        player.sendMessage(earnedLine(achievement, xpOf(achievement)));
        if (achievement.medal === 'gold') {
          world.sendMessage(sayAchievements(`§f${player.name} §7earned the Gold achievement §e${achievement.name}§7!`));
        }
      }
      try {
        player.playSound?.(EARNED_SOUND);
      } catch (error) {
        log?.warn(`Could not play the achievement sound: ${error}`);
      }
    },
  });
}
