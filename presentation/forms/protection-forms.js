// The Island Team page in the Gumdum Realm Book: your team and its roles, inviting an online
// player, accepting invites, the teams you are on, and leaving or removing players.
import { MAX_TEAM, TeamRole, mayManage, roleLabel, roleOf } from '../../domain/protection/team-roster.js';
import { INVITE_TICKS } from '../../domain/protection/team-invites.js';

export const PROTECTION_BRAND = '§a[Team]§r';
export const sayProtection = text => `${PROTECTION_BRAND} ${text}`;

const ICON = Object.freeze({
  invite: 'textures/ui/friend_glyph',
  invites: 'textures/items/paper',
  member: 'textures/ui/permissions_member_star',
  coOwner: 'textures/ui/permissions_op_crown',
  team: 'textures/ui/icon_multiplayer',
  remove: 'textures/ui/icon_trash',
});
const INVITE_MINUTES = Math.round(INVITE_TICKS / 1200);

const ownerLabel = roster => roster.ownerName || 'Unknown';
const roleColour = role => (role === TeamRole.CO_OWNER ? '§6' : '§a');

export function createProtectionForms({ ui, forms, system, world, protection, module }) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);
  const say = sayProtection;
  const online = playerId => world.getPlayers().find(other => other.id === playerId && other.isValid) ?? null;
  const tell = (playerId, text) => online(playerId)?.sendMessage(say(text));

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

  async function confirm(player, title, body, yes) {
    const response = await forms.show(player, () => new MessageFormData().title(title).body(body).button1(yes).button2('Cancel'));
    return Boolean(response && !response.canceled && response.selection === 0);
  }

  function attempt(player, action) {
    try {
      return action();
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  function rosterLines(roster) {
    return [
      `§6• §f${ownerLabel(roster)} §8(Owner)`,
      ...roster.members.map(entry => `${roleColour(entry.role)}• §f${entry.name} §8(${roleLabel(entry.role)})`),
    ];
  }

  async function open(player) {
    protection.noteOwnerName(player.id, player.name);
    const roster = protection.rosterOf(player.id);
    const invites = protection.invitesFor(player.id, system.currentTick);
    const others = protection.teamsOf(player.id).filter(team => team.ownerId !== player.id);
    const buttons = [
      ...(invites.length ? [{ label: `§lInvites §r§8(${invites.length})\n§8Teams asking you to join`, icon: ICON.invites, run: () => invitesPage(player) }] : []),
      ...(roster.members.length < MAX_TEAM ? [{ label: '§lInvite a Player§r\n§8Build together on your islands', icon: ICON.invite, run: () => invitePlayer(player, player.id) }] : []),
      ...roster.members.map(entry => ({
        label: `§l${entry.name}§r\n§8${roleLabel(entry.role)}`,
        icon: entry.role === TeamRole.CO_OWNER ? ICON.coOwner : ICON.member,
        run: () => manageMember(player, entry),
      })),
      ...others.map(team => ({ label: `§l${ownerLabel(team)}'s Team§r\n§8You are ${roleLabel(roleOf(team, player.id)).toLowerCase()}`, icon: ICON.team, run: () => teamPage(player, team.ownerId) })),
      { label: 'Back', run: () => module.backToBook(player) },
    ];
    const body = [
      '§fYour islands are protected.',
      '§7Only your team can build, break, or use blocks (chests, doors,',
      '§7furnaces…) around your islands. Visitors can look around.',
      '§7Co-owners can also invite members and deal with visitors.',
      '',
      `§7Your team  §f${roster.members.length}§8/§f${MAX_TEAM}`,
      ...rosterLines(roster),
    ].join('\n');
    await menu(player, '§l§aIsland Team', body, buttons);
  }

  async function invitePlayer(player, ownerId) {
    const roster = protection.rosterOf(ownerId);
    const isOwner = ownerId === player.id;
    const candidates = world.getPlayers().filter(other => other.id !== player.id && other.id !== ownerId && !roleOf(roster, other.id));
    if (!candidates.length) {
      player.sendMessage(say('§7Nobody else online to invite right now. They need to be online to get an invite.'));
      later(() => (isOwner ? open(player) : teamPage(player, ownerId)));
      return;
    }
    const roles = isOwner ? [TeamRole.MEMBER, TeamRole.CO_OWNER] : [TeamRole.MEMBER];
    const response = await forms.show(player, () => {
      const form = new ModalFormData()
        .title('§l§aInvite a Player')
        .label(`§7Members build, break, and open containers on ${isOwner ? 'your' : `${ownerLabel(roster)}'s`} islands. Co-owners can also invite members and deal with visitors. They have ${INVITE_MINUTES} minutes to accept.`)
        .dropdown('Player', candidates.map(other => other.name), { defaultValueIndex: 0 });
      if (roles.length > 1) {
        form.dropdown('Role', roles.map(roleLabel), { defaultValueIndex: 0 });
      }
      return form.submitButton('Invite');
    });
    if (response && !response.canceled) {
      const [playerIndex, roleIndex] = (response.formValues ?? []).filter(value => typeof value === 'number');
      const chosen = candidates[playerIndex ?? 0];
      const role = roles[roleIndex ?? 0] ?? TeamRole.MEMBER;
      if (chosen?.isValid) {
        const sent = attempt(player, () => protection.invite({ actorId: player.id, ownerId, playerId: chosen.id, name: chosen.name, role, now: system.currentTick }));
        if (sent) {
          const team = isOwner ? 'your' : `${ownerLabel(roster)}'s`;
          player.sendMessage(say(`§aInvite sent: §f${chosen.name}§a as ${roleLabel(role).toLowerCase()} of ${team} team.`));
          chosen.sendMessage(say(`§f${player.name}§a invited you to §f${ownerLabel(roster)}'s§a island team as ${roleLabel(role).toLowerCase()}. Open the Realm Book → Island Team → Invites to accept (${INVITE_MINUTES} minutes).`));
        }
      }
    }
    later(() => (isOwner ? open(player) : teamPage(player, ownerId)));
  }

  async function invitesPage(player) {
    const invites = protection.invitesFor(player.id, system.currentTick);
    const buttons = [
      ...invites.map(pending => ({ label: `§l${pending.ownerName || 'Unknown'}'s Team§r\n§8As ${roleLabel(pending.role).toLowerCase()}`, icon: ICON.team, run: () => answerInvite(player, pending) })),
      { label: 'Back', run: () => open(player) },
    ];
    await menu(player, '§l§aInvites', invites.length ? '§7Pick an invite to accept or decline it.' : '§7No invites right now.', buttons);
  }

  async function answerInvite(player, pending) {
    const name = pending.ownerName || 'Unknown';
    const response = await forms.show(player, () => new MessageFormData()
      .title(`§l§a${name}'s Team`)
      .body(`§fJoin ${name}'s island team as ${roleLabel(pending.role).toLowerCase()}?\n\n§7You keep your own islands. You can leave any time from Island Team.`)
      .button1('§aJoin')
      .button2('Decline'));
    if (response && !response.canceled) {
      if (response.selection === 0) {
        const joined = attempt(player, () => protection.accept({ playerId: player.id, ownerId: pending.ownerId, now: system.currentTick }));
        if (joined) {
          player.sendMessage(say(`§aYou joined §f${name}'s§a team. Build away!`));
          for (const id of new Set([pending.ownerId, pending.invitedBy])) {
            tell(id, `§f${player.name}§a joined ${id === pending.ownerId ? 'your' : `${name}'s`} team.`);
          }
        }
      } else if (attempt(player, () => protection.decline({ playerId: player.id, ownerId: pending.ownerId }))) {
        player.sendMessage(say(`§7You declined ${name}'s invite.`));
      }
    }
    later(() => open(player));
  }

  async function manageMember(player, entry) {
    const promote = entry.role === TeamRole.MEMBER;
    const buttons = [
      {
        label: promote ? '§lMake Co-owner§r\n§8Can invite members and deal with visitors' : '§lMake Member§r\n§8Builds, but manages nothing',
        icon: promote ? ICON.coOwner : ICON.member,
        run: () => {
          const role = promote ? TeamRole.CO_OWNER : TeamRole.MEMBER;
          if (attempt(player, () => protection.changeRole({ actorId: player.id, ownerId: player.id, playerId: entry.playerId, role }))) {
            player.sendMessage(say(`§f${entry.name}§a is now ${roleLabel(role).toLowerCase()}.`));
            tell(entry.playerId, `§f${player.name}§a made you ${roleLabel(role).toLowerCase()} of their team.`);
          }
          later(() => open(player));
        },
      },
      { label: '§lRemove from Team§r\n§8They can no longer build here', icon: ICON.remove, run: () => removePlayer(player, player.id, entry) },
      { label: 'Back', run: () => open(player) },
    ];
    await menu(player, `§l§a${entry.name}`, `§f${entry.name} §7is ${roleLabel(entry.role).toLowerCase()} of your team.`, buttons);
  }

  async function removePlayer(player, ownerId, entry) {
    const isOwner = ownerId === player.id;
    if (await confirm(player, '§l§cRemove from Team?', `§f${entry.name} will no longer be able to build on ${isOwner ? 'your' : 'these'} islands.`, '§cRemove')) {
      const roster = attempt(player, () => protection.remove({ actorId: player.id, ownerId, playerId: entry.playerId }));
      if (roster) {
        player.sendMessage(say(`§f${entry.name}§7 is no longer on the team.`));
        tell(entry.playerId, `§7You were removed from §f${ownerLabel(roster)}'s§7 team.`);
        if (!isOwner) {
          tell(ownerId, `§f${player.name}§7 removed §f${entry.name}§7 from your team.`);
        }
      }
    }
    later(() => (isOwner ? open(player) : teamPage(player, ownerId)));
  }

  async function teamPage(player, ownerId) {
    const roster = protection.rosterOf(ownerId);
    const role = roleOf(roster, player.id);
    if (!role) {
      player.sendMessage(say('§7You are no longer on that team.'));
      later(() => open(player));
      return;
    }
    const manages = mayManage(role);
    const buttons = [
      ...(manages && roster.members.length < MAX_TEAM ? [{ label: '§lInvite a Member§r\n§8Build together here', icon: ICON.invite, run: () => invitePlayer(player, ownerId) }] : []),
      ...(manages ? roster.members.filter(entry => entry.role === TeamRole.MEMBER && entry.playerId !== player.id)
        .map(entry => ({ label: `§lRemove ${entry.name}§r\n§8Member`, icon: ICON.remove, run: () => removePlayer(player, ownerId, entry) })) : []),
      { label: '§lLeave Team§r\n§8Stop building on these islands', icon: ICON.remove, run: () => leave(player, roster) },
      { label: 'Back', run: () => open(player) },
    ];
    const body = [`§7You are ${roleLabel(role).toLowerCase()} of this team.`, '', ...rosterLines(roster)].join('\n');
    await menu(player, `§l§a${ownerLabel(roster)}'s Team`, body, buttons);
  }

  async function leave(player, roster) {
    if (await confirm(player, '§l§cLeave Team?', `§fYou will no longer be able to build on ${ownerLabel(roster)}'s islands.`, '§cLeave')) {
      if (attempt(player, () => protection.remove({ actorId: player.id, ownerId: roster.ownerId, playerId: player.id }))) {
        player.sendMessage(say(`§7You left ${ownerLabel(roster)}'s team.`));
        tell(roster.ownerId, `§f${player.name}§7 left your team.`);
      }
    }
    later(() => open(player));
  }

  return Object.freeze({ open });
}
