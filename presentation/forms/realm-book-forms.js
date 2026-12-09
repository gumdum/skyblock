// The Gumdum Realm Book: the hub, the Skyblock page, display settings, the mode screen, the
// welcome screen, milestones, and how-to-play.
import { PlayMode } from '../../domain/players/play-mode.js';
import { normalizeSettings, DISPLAY_STYLES, COLOR_THEMES, UPDATE_SPEEDS } from '../../domain/players/player-settings.js';
import { BIOME_THEMES } from '../../domain/islands/biome-themes.js';
import { ITEM_MILESTONES, HARDCORE_STREAKS, ALL_ISLANDS_MILESTONE, visitMilestoneId, milestoneTitle } from '../../domain/players/milestones.js';
import { HARDCORE_MARK, modeLabel, say } from '../messages/texts.js';

const ICON = Object.freeze({
  skyblock: 'textures/blocks/grass_side_carried',
  module: 'textures/items/book_enchanted',
  settings: 'textures/ui/settings_glyph_color_2x',
  hardcore: 'textures/items/totem',
  survival: 'textures/blocks/sapling_oak',
  milestones: 'textures/items/emerald',
  guide: 'textures/items/book_writable',
  help: 'textures/items/paper',
  map: 'textures/items/map_filled',
  startOver: 'textures/blocks/tnt_side',
  view: 'textures/items/ender_eye',
  // The Help page: our own icons in the main resource pack (infrastructure/packaging/generators/
  // help_icons.py), and vanilla ones for the other servers.
  discord: 'textures/gumdum/help/chat',
  website: 'textures/gumdum/help/globe',
  friend: 'textures/gumdum/help/friend',
  code: 'textures/gumdum/help/code',
  hardcoreServer: 'textures/ui/hardcore/heart',
  smpServer: 'textures/items/iron_pickaxe',
});


const STYLE_LABELS = { condensed: 'Condensed · one line', stacked: 'Stacked · one per line' };
const COLOR_LABELS = { gold: 'Gumdum Gold', aqua: 'Aqua', white: 'Plain White' };
const SPEED_LABELS = { smooth: 'Smooth · 0.5 s', balanced: 'Balanced · 1 s', relaxed: 'Relaxed · 2 s' };
// A run's milestones: one per biome island it has (21 or 22, by when it began), then the rest.
const OTHER_MILESTONES = 1 + ITEM_MILESTONES.length + HARDCORE_STREAKS.length;
const islandsOfRun = status => (status?.biomeIslands?.length ? status.biomeIslands : BIOME_THEMES.map(theme => theme.id));

export function createRealmBookForms({
  ui, forms, system, journey, modes, settings, registry, onModeChosen, onHardcore, onStartOver, viewing = null, onViewIslands = null, log,
  onSettingsSaved = null,
}) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);

  function statusLines(status) {
    if (!status.active) {
      return '§7You have not started an island yet.';
    }
    const lines = [
      `§7Mode  ${modeLabel(status.mode)}${status.mode === PlayMode.HARDCORE ? ` §8· §f${status.hardcoreDays} day${status.hardcoreDays === 1 ? '' : 's'} strong` : ''}`,
      `§7Island Day  §f${status.islandDay}`,
      `§7Islands built  §f${status.built}§8/§f${status.total}`,
      `§7Milestones  §f${status.milestones}§8/§f${islandsOfRun(status).length + OTHER_MILESTONES}`,
    ];
    return lines.join('\n');
  }

  // ---- Hub -------------------------------------------------------------------------------
  async function openBook(player) {
    const modules = registry.modules();
    const status = journey.status(player.id);
    const response = await forms.show(player, () => {
      const form = new ActionFormData()
        .title('§l§6Gumdum Realm Book')
        .body(`§fWelcome back, §6${player.name}§f.\n${status.active ? `${modeLabel(status.mode)} §8· §7Island Day §f${status.islandDay}` : '§7Your adventure starts here.'}`)
        .divider();
      for (const module of modules) {
        const subtitle = module.id === registry.skyblock.id ? 'Island, mode & display' : (module.summary || `v${module.version}`);
        form.button(`§l${module.buttonLabel}§r\n§8${subtitle}`, module.icon ?? (module.id === registry.skyblock.id ? ICON.skyblock : ICON.module));
      }
      form.button('§lHelp§r\n§8Discord, website, servers & code', ICON.help);
      return form;
    });
    if (!response || response.canceled) {
      return;
    }
    if (response.selection === modules.length) {
      later(() => openHelp(player));
      return;
    }
    const module = modules[response.selection];
    if (!module) {
      return;
    }
    if (module.id === registry.skyblock.id) {
      later(() => openSkyblock(player));
      return;
    }
    later(() => {
      try {
        player.runCommand(`scriptevent ${module.route?.scriptEventId} ${module.route?.message ?? 'open'}`);
      } catch (error) {
        log.warn(`Could not open module ${module.id}: ${error}`);
        player.sendMessage(say(`${module.buttonLabel} could not be opened right now.`));
      }
    });
  }

  // Bedrock forms show pictures only on buttons, so each link is a button with its icon; pressing
  // one opens a small page with the address (nothing goes to chat).
  const HELP_LINKS = Object.freeze([
    { label: '§lDiscord§r\n§8discord.gumdum.com', icon: ICON.discord, title: 'Discord', lines: ['§bdiscord.gumdum.com', '', '§7Chat, news, and help from other players.'] },
    { label: '§lWebsite & Wiki§r\n§8gumdum.com · how to play & connect', icon: ICON.website, title: 'Website & Wiki', lines: ['§bgumdum.com', '', '§7The wiki: how to play and how to connect.'] },
    { label: '§lJoin from Xbox§r\n§8Add friend gumdumskyblock', icon: ICON.friend, title: 'Join from Xbox', lines: ['§fAdd §bgumdumskyblock§f as an Xbox friend.', '', '§7It invites you automatically, so this server shows up under Friends.'] },
    { label: '§lGumdum Hardcore§r\n§8Add friend gumdumhc · vanilla', icon: ICON.hardcoreServer, title: 'Gumdum Hardcore', lines: ['§fAdd §bgumdumhc§f as an Xbox friend.', '', '§7Hardcore vanilla: one life.'] },
    { label: '§lGumdum SMP§r\n§8Add friend gumdumsmp · Survival, Hard', icon: ICON.smpServer, title: 'Gumdum SMP', lines: ['§fAdd §bgumdumsmp§f as an Xbox friend.', '', '§7Vanilla Survival on Hard.'] },
    { label: '§lSource Code§r\n§8github.com/gumdum/skyblock', icon: ICON.code, title: 'Source Code', lines: ['§bgithub.com/gumdum/skyblock', '', '§7Download the code for this game.'] },
  ]);

  async function openHelp(player) {
    const response = await forms.show(player, () => {
      const form = new ActionFormData()
        .title('§l§6Gumdum Help')
        .body('§fYour menu for everything Gumdum. Lost it? Type §e/skyblock:book§f.')
        .divider();
      for (const link of HELP_LINKS) {
        form.button(link.label, link.icon);
      }
      form.button('Back');
      return form;
    });
    if (!response || response.canceled) {
      return;
    }
    const link = HELP_LINKS[response.selection];
    later(() => (link ? openHelpLink(player, link) : openBook(player)));
  }

  async function openHelpLink(player, link) {
    const response = await forms.show(player, () => new ActionFormData()
      .title(`§l§6${link.title}`)
      .body(link.lines.join('\n'))
      .button('Back', link.icon));
    if (response && !response.canceled) {
      later(() => openHelp(player));
    }
  }

  // ---- Skyblock page ---------------------------------------------------------------------
  async function openSkyblock(player) {
    const status = journey.status(player.id);
    if (!status.active) {
      later(() => openWelcome(player));
      return;
    }
    const buttons = [
      { label: '§lDisplay Settings§r\n§8Coordinates, island day & more', icon: ICON.settings, run: () => openSettings(player) },
      status.mode === PlayMode.HARDCORE
        ? { label: `§l§c${HARDCORE_MARK} Hardcore§r\n§8No way back. That's the point.`, icon: ICON.hardcore, run: () => openHardcoreInfo(player) }
        : { label: '§lGame Mode§r\n§8Survival · go Hardcore?', icon: ICON.hardcore, run: () => confirmHardcore(player, false) },
      { label: '§lMilestones§r\n§8Islands reached & firsts', icon: ICON.milestones, run: () => openMilestones(player) },
      { label: '§lHow to Play§r\n§8Tips for surviving the sky', icon: ICON.guide, run: () => openGuide(player) },
      { label: '§lStart Over§r\n§8Retire these islands, begin again', icon: ICON.startOver, run: () => confirmStartOver(player) },
      { label: 'Back', run: () => openBook(player) },
    ];
    const response = await forms.show(player, () => {
      const form = new ActionFormData()
        .title('§l§2Gumdum Skyblock')
        .body(statusLines(status))
        .divider();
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
      const chosen = buttons[response.selection];
      if (chosen) {
        later(chosen.run);
      }
    }
  }

  // ---- Display settings ------------------------------------------------------------------
  async function openSettings(player) {
    const current = normalizeSettings(journey.status(player.id).profile?.settings);
    const speeds = Object.keys(UPDATE_SPEEDS);
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§6Display Settings')
      .header('On-screen display')
      .label('§7Shown just above your hotbar. Hardcore players always see their ☠ streak.')
      .toggle('Coordinates', { defaultValue: current.showCoordinates })
      .toggle('Island day', { defaultValue: current.showIslandDay })
      .toggle('Dimension', { defaultValue: current.showDimension })
      .divider()
      .dropdown('Layout', DISPLAY_STYLES.map(style => STYLE_LABELS[style]), { defaultValueIndex: DISPLAY_STYLES.indexOf(current.style) })
      .dropdown('Colour', COLOR_THEMES.map(theme => COLOR_LABELS[theme]), { defaultValueIndex: COLOR_THEMES.indexOf(current.colorTheme) })
      .dropdown('Refresh', speeds.map(speed => SPEED_LABELS[speed]), { defaultValueIndex: speeds.indexOf(current.updateSpeed) })
      .divider()
      .header('gumdum.com')
      .label('§7Your score sheet on the website\'s Skyblock players and leaderboard pages: rank, days, achievements, and what you last wore. Off, the website leaves you out entirely.')
      .toggle('Show me on gumdum.com', { defaultValue: current.showOnWebsite })
      .submitButton('Save'));
    if (!response || response.canceled) {
      later(() => openSkyblock(player));
      return;
    }
    // Headers, labels, and dividers carry no value; keep only the answers, in order.
    const values = (response.formValues ?? []).filter(value => value !== undefined && value !== null);
    const [showCoordinates, showIslandDay, showDimension, style, colour, speed, showOnWebsite] = values;
    try {
      settings.save(player.id, {
        showCoordinates: Boolean(showCoordinates),
        showIslandDay: Boolean(showIslandDay),
        showDimension: Boolean(showDimension),
        style: DISPLAY_STYLES[style] ?? current.style,
        colorTheme: COLOR_THEMES[colour] ?? current.colorTheme,
        updateSpeed: speeds[speed] ?? current.updateSpeed,
        showOnWebsite: showOnWebsite === undefined ? current.showOnWebsite : Boolean(showOnWebsite),
      });
      player.sendMessage(say('§aDisplay settings saved.'));
      onSettingsSaved?.(player);
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
    }
    later(() => openSkyblock(player));
  }

  // ---- Mode ------------------------------------------------------------------------------
  async function confirmHardcore(player, starting) {
    const response = await forms.show(player, () => new MessageFormData()
      .title(`§l§c${HARDCORE_MARK} Go Hardcore?`)
      .body([
        `§c${HARDCORE_MARK} Hardcore is forever.§r`,
        '',
        '§f• §7One life. Die, and these islands are lost for good:',
        '§7  you start over on a brand-new one.',
        '§f• §7No teleport home (My Island in Visit Islands is Survival only).',
        `§f• §7Your name carries the §c${HARDCORE_MARK}§7 and your streak shows on screen.`,
        '',
        starting ? '§8You can always move up to Hardcore later.' : '§8There is no way back to Survival for this island.',
      ].join('\n'))
      .button1(`§c${HARDCORE_MARK} Go Hardcore`)
      .button2(starting ? 'Back' : 'Stay Survival'));
    const confirmed = response && !response.canceled && response.selection === 0;
    if (starting) {
      later(() => (confirmed ? onModeChosen(player, PlayMode.HARDCORE) : openWelcome(player)));
      return;
    }
    if (confirmed) {
      later(() => onHardcore(player));
    } else {
      later(() => openSkyblock(player));
    }
  }

  async function openHardcoreInfo(player) {
    const status = journey.status(player.id);
    const response = await forms.show(player, () => new ActionFormData()
      .title(`§l§c${HARDCORE_MARK} Hardcore`)
      .body([
        `§fYou have been Hardcore for §c${status.hardcoreDays}§f day${status.hardcoreDays === 1 ? '' : 's'}.`,
        '',
        '§7One life on these islands. There is no way back to Survival.',
        '§7That is the point.',
      ].join('\n'))
      .button('Back'));
    if (response && !response.canceled) {
      later(() => openSkyblock(player));
    }
  }

  // ---- Start Over -------------------------------------------------------------------------
  // Two confirmations: what happens, then a last chance to back out.
  async function confirmStartOver(player) {
    const first = await forms.show(player, () => new MessageFormData()
      .title('§l§eStart Over?')
      .body([
        '§fBegin again on brand-new islands.',
        '',
        '§f• §7Your current islands are retired and §flocked§7: nobody can visit or build there, not even you.',
        '§f• §7Then they are cleared away for good. There is no way to get them back.',
        '§f• §7Your inventory, armour, experience and ender chest are emptied.',
        '§f• §7You choose Survival or Hardcore again.',
      ].join('\n'))
      .button1('§eContinue')
      .button2('Keep my islands'));
    if (!first || first.canceled || first.selection !== 0) {
      later(() => openSkyblock(player));
      return;
    }
    const second = await forms.show(player, () => new MessageFormData()
      .title('§l§cAre you sure?')
      .body([
        '§cThis cannot be undone.§r',
        '',
        '§7Everything you carry and your current islands will be gone.',
      ].join('\n'))
      .button1('§cStart Over now')
      .button2('Cancel'));
    if (second && !second.canceled && second.selection === 0) {
      later(() => onStartOver(player));
    } else {
      later(() => openSkyblock(player));
    }
  }

  // ---- Welcome (first join and after a Hardcore death) -----------------------------------
  async function openWelcome(player) {
    const restarting = (journey.status(player.id).profile?.runs ?? 0) > 0;
    // After a Hardcore death: look round the old islands first (view-only), or keep looking.
    const viewingNow = Boolean(viewing?.isViewing(player.id));
    const canView = !viewingNow && Boolean(viewing?.canView(player.id)) && typeof onViewIslands === 'function';
    const response = await forms.show(player, () => {
      const form = new ActionFormData()
        .title('§l§6Welcome to Gumdum Skyblock')
        .body([
          restarting
            ? '§fA fresh sky. A brand-new home island, and a new ring of biome islands around it.'
            : `§fYour own island in the sky, and ${BIOME_THEMES.length} biome islands scattered around it, waiting to be bridged to.`,
          '',
          '§7Pick how you want to play. You can move up to Hardcore later, but never back down.',
          ...(viewingNow ? ['', '§7You are looking round your old islands. Close this to keep looking.'] : []),
          ...(canView ? ['', '§7Or look round your old islands first, flying, before they are cleared away.'] : []),
        ].join('\n'))
        .divider()
        .button('§l§2Survival§r\n§8Die and respawn at home', ICON.survival)
        .button(`§l§c${HARDCORE_MARK} Hardcore§r\n§8One life per run`, ICON.hardcore);
      if (canView) {
        form.button('§lView my old islands§r\n§8Fly round them first', ICON.view);
      }
      return form;
    });
    if (!response || response.canceled) {
      // A player cannot leave the lobby without choosing, so ask again shortly (not while viewing).
      system.runTimeout(() => {
        if (player.isValid && !journey.status(player.id).active && !viewing?.isViewing(player.id)) {
          openWelcome(player);
        }
      }, 60);
      return;
    }
    if (response.selection === 0) {
      later(() => onModeChosen(player, PlayMode.SURVIVAL));
    } else if (response.selection === 1) {
      later(() => confirmHardcore(player, true));
    } else if (canView) {
      later(() => onViewIslands(player));
    }
  }

  // ---- Milestones and guide --------------------------------------------------------------
  async function openMilestones(player) {
    const status = journey.status(player.id);
    const held = new Set(status.profile?.milestones ?? []);
    const line = id => (held.has(id) ? `§a✔ §f${milestoneTitle(id)}` : '§8• ???');
    const visits = islandsOfRun(status).map(visitMilestoneId);
    const reached = visits.filter(id => held.has(id)).length;
    const body = [
      `§6Islands reached  §f${reached}§8/§f${visits.length}`,
      ...visits.filter(id => held.has(id)).map(line),
      held.has(ALL_ISLANDS_MILESTONE) ? line(ALL_ISLANDS_MILESTONE) : '',
      '',
      '§6Firsts',
      ...ITEM_MILESTONES.map(milestone => line(milestone.id)),
      '',
      `§6Hardcore streaks`,
      ...HARDCORE_STREAKS.map(days => line(`hardcore:${days}`)),
    ].filter(text => text !== '').join('\n');
    const response = await forms.show(player, () => new ActionFormData().title('§l§6Milestones').body(body).button('Back'));
    if (response && !response.canceled) {
      later(() => openSkyblock(player));
    }
  }

  async function openGuide(player) {
    const response = await forms.show(player, () => new ActionFormData()
      .title('§l§6How to Play')
      .body([
        '§fYou start with one tree. Everything else is out there.',
        '',
        '§6Your first hour',
        '§7• Punch the tree, plant every sapling, never fell your last one.',
        '§7• The nearest islands hold the essentials: §firon§7, §fwater§7, §flava§7 and §fsand§7.',
        '§7• Bridge carefully. Crouch at the edge. The void keeps everything it takes.',
        '§7• Get a bucket, then make a cobblestone generator (water next to lava).',
        '§7• Want a clean slate? §fStart Over§7 on the Skyblock page.',
        '',
        '§6Finding your way',
        '§7• Coordinates show above your hotbar (turn them off in Display Settings).',
        `§7• Every biome island has its own blocks, trees and animals. Find all ${islandsOfRun(journey.status(player.id)).length}.`,
        '',
        '§6Commands',
        '§7• §f/skyblock:home§7  back home (Survival; also My Island in Visit Islands)',
        '§7• §f/skyblock:hardcore§7  go Hardcore',
        '§7• §f/skyblock:book§7  get a new Realm Book',
      ].join('\n'))
      .button('Back'));
    if (response && !response.canceled) {
      later(() => openSkyblock(player));
    }
  }

  return Object.freeze({ openBook, openSkyblock, openSettings, openWelcome, confirmHardcore, confirmStartOver, openMilestones });
}
