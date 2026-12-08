// The Visit Islands page in the Gumdum Realm Book: warping to open islands, your island's warp,
// open or closed, visitors (kick and ban), the ban list, and team chat.
import { roleOf, TeamRole } from '../../domain/protection/team-roster.js';
import { MAX_BANS } from '../../domain/teams/island-visits.js';
import { MAX_CHAT_LENGTH } from '../../domain/teams/team-chat.js';
import { WARMUP_TICKS } from '../../domain/teams/island-warp.js';

export const TEAMS_BRAND = '§b[Visits]§r';
export const sayTeams = text => `${TEAMS_BRAND} ${text}`;

const ICON = Object.freeze({
  island: 'textures/blocks/grass_side_carried',
  team: 'textures/ui/icon_multiplayer',
  manage: 'textures/ui/settings_glyph_color_2x',
  chat: 'textures/items/book_writable',
  warp: 'textures/items/ender_pearl',
  back: 'textures/items/ender_eye',
  home: 'textures/items/bed_red',
  lock: 'textures/ui/lock',
  kick: 'textures/items/feather',
  ban: 'textures/blocks/barrier',
  remove: 'textures/ui/icon_trash',
});
const WARMUP_SECONDS = Math.round(WARMUP_TICKS / 20);

// controls: { startWarp(player, ownerId), startReturn(player), goHome(player), hasReturn(player), kick(player, ownerId, target), ban(player, ownerId, target),
//             sendChat(player, text), groundOf(player), presence() }
export function createTeamsForms({ ui, forms, system, world, visits, controls, module }) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);
  const say = sayTeams;

  async function menu(player, title, body, buttons) {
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

  // "your" for the player's own team, else "<Owner>'s".
  function chatName(player, roster) {
    return roster.ownerId === player.id ? 'your' : `${roster.ownerName || visits.ownerNameOf(roster.ownerId)}'s`;
  }

  function attempt(player, action) {
    try {
      return action() ?? true;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  async function open(player) {
    const managed = visits.managedIsland(player.id, player.location, player.dimension.id);
    const teams = visits.chatTeamsOf(player.id);
    const chatWith = teams.length ? visits.currentChatTeam(player.id) : null;
    const isOnline = ownerId => world.getPlayers().some(other => other.id === ownerId);
    const list = visits.visitList(player.id, isOnline);
    const canReturn = Boolean(controls.hasReturn?.(player));
    const canGoHome = visits.mayGoHome(player.id);
    const buttons = [
      ...(canGoHome ? [{ label: '§lMy Island§r\n§8Go home', icon: ICON.home, run: () => controls.goHome(player) }] : []),
      ...(canReturn ? [{ label: '§lReturn§r\n§8Back to where you warped from', icon: ICON.back, run: () => controls.startReturn(player) }] : []),
      ...(managed ? [{
        label: `§lManage ${managed === player.id ? 'Your Island' : `${visits.ownerNameOf(managed)}'s Island`}§r\n§8Warp, visitors, bans`,
        icon: ICON.manage,
        run: () => islandPage(player, managed),
      }] : []),
      ...(teams.length ? [{ label: `§lTeam Chat§r\n§8Talking to ${chatName(player, chatWith)} team`, icon: ICON.chat, run: () => chatPage(player) }] : []),
      ...list.map(entry => (entry.warp ? {
        label: `§l${entry.ownerName}'s Island§r\n${entry.team ? '§3Your team' : entry.online ? '§2● Online' : '§8Offline'}`,
        icon: entry.team ? ICON.team : ICON.island,
        run: () => controls.startWarp(player, entry.ownerId),
      } : {
        label: `§l${entry.ownerName}'s Island§r\n§8Your team · no warp set`,
        icon: ICON.team,
        run: () => {
          player.sendMessage(say(`§f${entry.ownerName}'s§7 island has no warp yet. The owner or a co-owner sets one under §fManage Island§7 while standing on it.`));
          later(() => open(player));
        },
      })),
      { label: 'Back', run: () => module.backToBook(player) },
    ];
    const body = [
      '§fVisit other islands.',
      `§7Pick an island, then stand still for ${WARMUP_SECONDS} seconds to warp there.`,
      '§7Warps leave from an island or Expedition Island, not from the lobby or an expedition.',
      '§7Visitors can look around but cannot build or open anything.',
      canGoHome
        ? (canReturn ? '§fMy Island§7 takes you home from anywhere; §fReturn§7 goes back to where you warped from.' : '§fMy Island§7 takes you home from anywhere.')
        : (canReturn ? '§7Press §fReturn§7 to go back to where you warped from.' : '§7Hardcore islanders find their own way home.'),
      '',
      list.some(entry => entry.warp) ? `§7Open islands  §f${list.filter(entry => entry.warp).length}` : '§8No open islands have a warp yet.',
    ].join('\n');
    await menu(player, '§l§bVisit Islands', body, buttons);
  }

  async function islandPage(player, ownerId) {
    const view = visits.islandView(ownerId);
    const role = roleOf(view.roster, player.id);
    if (role !== TeamRole.OWNER && role !== TeamRole.CO_OWNER) {
      player.sendMessage(say('§7You no longer manage that island.'));
      later(() => open(player));
      return;
    }
    const visitors = visits.visitorsOn(ownerId, controls.presence());
    const back = () => islandPage(player, ownerId);
    const buttons = [
      { label: '§lSet Warp Here§r\n§8Visitors land where you stand', icon: ICON.warp, run: () => {
        if (attempt(player, () => visits.setWarp({ actorId: player.id, ownerId, position: player.location, yaw: player.getRotation().y, dimensionId: player.dimension.id, ground: controls.groundOf(player) }))) {
          player.sendMessage(say('§aWarp set. Visitors will land here.'));
        }
        later(back);
      } },
      ...(view.warp ? [{ label: '§lRemove Warp§r\n§8Nobody can warp here', icon: ICON.remove, run: () => {
        if (attempt(player, () => visits.clearWarp({ actorId: player.id, ownerId }))) {
          player.sendMessage(say('§7Warp removed.'));
        }
        later(back);
      } }] : []),
      ...(role === TeamRole.OWNER ? [{
        label: view.settings.open ? '§lClose Island§r\n§8Only your team may come' : '§lOpen Island§r\n§8Anyone may visit',
        icon: ICON.lock,
        run: () => {
          if (attempt(player, () => visits.setOpen({ actorId: player.id, ownerId, open: !view.settings.open }))) {
            player.sendMessage(say(view.settings.open ? '§7Island closed. Only your team may come.' : '§aIsland open. Anyone may visit.'));
          }
          later(back);
        },
      }] : []),
      { label: `§lVisitors §r§8(${visitors.length})\n§8Kick or ban`, icon: ICON.kick, run: () => visitorsPage(player, ownerId) },
      ...(view.settings.bans.length < MAX_BANS ? [{ label: '§lBan a Player§r\n§8Keep someone away', icon: ICON.ban, run: () => banSomeone(player, ownerId) }] : []),
      ...(view.settings.bans.length ? [{ label: `§lBanned §r§8(${view.settings.bans.length})\n§8Unban`, icon: ICON.remove, run: () => bansPage(player, ownerId) }] : []),
      { label: 'Back', run: () => open(player) },
    ];
    const body = [
      `§f${view.ownerName}'s island is ${view.settings.open ? '§aopen§f' : '§cclosed§f'} to visitors.`,
      view.claim ? (view.warp ? '§7Warp: §fset' : '§7Warp: §8not set (stand on the island and press Set Warp)') : '§8No active island right now.',
      `§7Visiting now  §f${visitors.length}`,
      `§7Banned  §f${view.settings.bans.length}§8/§f${MAX_BANS}`,
    ].join('\n');
    await menu(player, `§l§b${view.ownerName}'s Island`, body, buttons);
  }

  async function visitorsPage(player, ownerId) {
    const visitors = visits.visitorsOn(ownerId, controls.presence());
    const buttons = [
      ...visitors.map(visitor => ({ label: `§l${visitor.name}§r\n§8Kick or ban`, icon: ICON.kick, run: () => visitorChoice(player, ownerId, visitor) })),
      { label: 'Back', run: () => islandPage(player, ownerId) },
    ];
    await menu(player, '§l§bVisitors', visitors.length ? '§7Players on the island who are not on its team.' : '§7Nobody is visiting right now.', buttons);
  }

  async function visitorChoice(player, ownerId, visitor) {
    const response = await forms.show(player, () => new MessageFormData()
      .title(`§l§b${visitor.name}`)
      .body(`§fKick sends ${visitor.name} to the lobby.\n§fBan does the same and keeps them away from now on.`)
      .button1('§cBan')
      .button2('Kick'));
    if (response && !response.canceled) {
      if (response.selection === 0) {
        controls.ban(player, ownerId, visitor);
      } else {
        controls.kick(player, ownerId, visitor);
      }
    }
    later(() => visitorsPage(player, ownerId));
  }

  async function banSomeone(player, ownerId) {
    const view = visits.islandView(ownerId);
    const candidates = world.getPlayers().filter(other => other.id !== ownerId && !roleOf(view.roster, other.id)
      && !view.settings.bans.some(entry => entry.playerId === other.id));
    if (!candidates.length) {
      player.sendMessage(say('§7Nobody online to ban. Players on the team must be removed from it first.'));
      later(() => islandPage(player, ownerId));
      return;
    }
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§cBan a Player')
      .label('§7They cannot warp here, and are sent to the lobby if they reach the island.')
      .dropdown('Player', candidates.map(other => other.name), { defaultValueIndex: 0 })
      .submitButton('Ban'));
    if (response && !response.canceled) {
      const [index] = (response.formValues ?? []).filter(value => typeof value === 'number');
      const chosen = candidates[index ?? 0];
      if (chosen?.isValid) {
        controls.ban(player, ownerId, { playerId: chosen.id, name: chosen.name });
      }
    }
    later(() => islandPage(player, ownerId));
  }

  async function bansPage(player, ownerId) {
    const { settings } = visits.islandView(ownerId);
    const buttons = [
      ...settings.bans.map(entry => ({ label: `§lUnban ${entry.name}§r`, icon: ICON.remove, run: () => {
        if (attempt(player, () => visits.unban({ actorId: player.id, ownerId, playerId: entry.playerId }))) {
          player.sendMessage(say(`§f${entry.name}§7 is no longer banned.`));
        }
        later(() => bansPage(player, ownerId));
      } })),
      { label: 'Back', run: () => islandPage(player, ownerId) },
    ];
    await menu(player, '§l§bBanned', settings.bans.length ? '§7Pick a player to unban.' : '§7Nobody is banned.', buttons);
  }

  async function chatPage(player) {
    const teams = visits.chatTeamsOf(player.id);
    if (!teams.length) {
      player.sendMessage(say('§7You are not on a team yet. Invite someone under Island Team.'));
      later(() => open(player));
      return;
    }
    const current = visits.currentChatTeam(player.id);
    const name = roster => chatName(player, roster);
    const buttons = [
      { label: '§lMessage Team§r\n§8Type a line for your team', icon: ICON.chat, run: () => writeMessage(player) },
      ...teams.filter(team => team.ownerId !== current.ownerId).map(team => ({
        label: `§lTalk to ${name(team)} team§r\n§8Switch team chat`,
        icon: ICON.team,
        run: () => {
          if (attempt(player, () => visits.chooseChatTeam(player.id, team.ownerId))) {
            player.sendMessage(say(`§aTeam chat now goes to ${name(team)} team.`));
          }
          later(() => chatPage(player));
        },
      })),
      { label: 'Back', run: () => open(player) },
    ];
    const body = [
      `§fTeam chat goes to ${name(current)} team.`,
      '§7Only online teammates see it.',
      '§7From chat: §f/skyblock:teamchat "your message"',
    ].join('\n');
    await menu(player, '§l§bTeam Chat', body, buttons);
  }

  async function writeMessage(player) {
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§bMessage Team')
      .textField('Message', `Up to ${MAX_CHAT_LENGTH} characters`)
      .submitButton('Send'));
    if (response && !response.canceled) {
      const [text] = (response.formValues ?? []).filter(value => typeof value === 'string');
      if (String(text ?? '').trim()) {
        controls.sendChat(player, text);
      }
    }
    later(() => chatPage(player));
  }

  return Object.freeze({ open });
}
