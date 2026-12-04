// The Waypoints page in the Gumdum Realm Book: the tracker switch, saving the current spot, and
// tracking, renaming, or deleting a saved waypoint. Also formats the tracker line shown above
// the hotbar.
import { MAX_WAYPOINTS, NAME_MAX_LENGTH } from '../../domain/waypoints/waypoint-book.js';
import { horizontalDistance } from '../../domain/waypoints/navigation.js';
import { dimensionLabel } from '../messages/texts.js';

export const WAYPOINT_BRAND = '§b[Waypoints]§r';
export const sayWaypoints = text => `${WAYPOINT_BRAND} ${text}`;
const say = sayWaypoints;

const ICON = Object.freeze({
  on: 'textures/items/compass_item',
  off: 'textures/blocks/barrier',
  add: 'textures/ui/plus',
  waypoint: 'textures/items/map_filled',
  track: 'textures/items/compass_item',
  rename: 'textures/items/name_tag',
  remove: 'textures/ui/icon_trash',
});

const coords = waypoint => `${waypoint.x}, ${waypoint.y}, ${waypoint.z}`;

// The tracker's line on the on-screen display.
export function trackerText(reading) {
  if (!reading) {
    return '';
  }
  const name = `§f${reading.waypoint.name}`;
  if (!reading.sameDimension) {
    return `§b⚑ ${name} §7in ${dimensionLabel(reading.waypoint.dimension)}§r`;
  }
  if (reading.arrived) {
    return `§a⚑ ${name} §7· you are here§r`;
  }
  const height = Math.abs(reading.height) >= 3 ? ` §8${reading.height > 0 ? '+' : ''}${reading.height}y` : '';
  return `§b⚑ ${name} §e${reading.arrow} §7${reading.distance}m${height}§r`;
}

export function createWaypointsForms({ ui, forms, system, waypoints, module, log }) {
  const { ActionFormData, ModalFormData, MessageFormData } = ui;
  const later = fn => system.run(fn);

  function attempt(player, action, success) {
    try {
      const result = action();
      if (success) {
        player.sendMessage(say(typeof success === 'function' ? success(result) : success));
      }
      return result;
    } catch (error) {
      player.sendMessage(say(`§c${error.message}`));
      return null;
    }
  }

  async function open(player) {
    const book = waypoints.bookOf(player.id);
    const tracked = book.waypoints.find(waypoint => waypoint.id === book.trackedId);
    const buttons = [
      book.trackerEnabled
        ? { label: '§lTracker: §aOn§r\n§8Tap to hide the arrow', icon: ICON.on, run: () => setTracker(player, false) }
        : { label: '§lTracker: §cOff§r\n§8Tap to show the arrow', icon: ICON.off, run: () => setTracker(player, true) },
      ...(book.waypoints.length < MAX_WAYPOINTS
        ? [{ label: '§lSave This Spot§r\n§8Name where you are standing', icon: ICON.add, run: () => saveHere(player) }]
        : []),
      ...book.waypoints.map(waypoint => ({
        label: `§l${waypoint.name}§r${waypoint.id === book.trackedId ? ' §b◀' : ''}\n§8${coords(waypoint)} · ${dimensionLabel(waypoint.dimension)}`,
        icon: ICON.waypoint,
        run: () => openWaypoint(player, waypoint.id),
      })),
      { label: 'Back', run: () => module.backToBook(player) },
    ];
    const body = [
      `§7Saved  §f${book.waypoints.length}§8/§f${MAX_WAYPOINTS}`,
      `§7Tracking  ${tracked ? `§f${tracked.name}` : '§8nothing'}${tracked && !book.trackerEnabled ? ' §8(tracker off)' : ''}`,
      '',
      '§8Your waypoints are private. The tracked one shows above your hotbar.',
    ].join('\n');
    const response = await forms.show(player, () => {
      const form = new ActionFormData().title('§l§bWaypoints').body(body).divider();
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

  function setTracker(player, enabled) {
    attempt(player, () => waypoints.setTracker(player.id, enabled), enabled ? '§aTracker on.' : 'Tracker off. Your waypoints are kept.');
    later(() => open(player));
  }

  async function saveHere(player) {
    const position = { x: Math.floor(player.location.x), y: Math.floor(player.location.y), z: Math.floor(player.location.z) };
    const dimension = player.dimension.id;
    const suggested = `Waypoint ${waypoints.bookOf(player.id).waypoints.length + 1}`;
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§bSave This Spot')
      .label(`§7${position.x}, ${position.y}, ${position.z} · ${dimensionLabel(dimension)}`)
      .textField(`Name (up to ${NAME_MAX_LENGTH} letters)`, 'Iron Island', { defaultValue: suggested })
      .submitButton('Save'));
    if (response && !response.canceled) {
      const [name] = (response.formValues ?? []).filter(value => typeof value === 'string');
      attempt(player, () => waypoints.save(player.id, { name: name || suggested, position, dimension }),
        result => `§aSaved §f${result.waypoint.name}§a and tracking it.`);
    }
    later(() => open(player));
  }

  async function openWaypoint(player, id) {
    const book = waypoints.bookOf(player.id);
    const waypoint = book.waypoints.find(candidate => candidate.id === id);
    if (!waypoint) {
      later(() => open(player));
      return;
    }
    const tracking = book.trackedId === id;
    const here = player.dimension.id === waypoint.dimension ? ` §8· §f${Math.round(horizontalDistance(player.location, waypoint))}m away` : '';
    const buttons = [
      tracking
        ? { label: '§lStop Tracking§r', icon: ICON.track, run: () => { attempt(player, () => waypoints.stopTracking(player.id), 'Stopped tracking.'); later(() => open(player)); } }
        : { label: '§lTrack§r\n§8Show the arrow to it', icon: ICON.track, run: () => { attempt(player, () => waypoints.track(player.id, id), `§aTracking §f${waypoint.name}§a.`); later(() => open(player)); } },
      { label: '§lRename§r', icon: ICON.rename, run: () => rename(player, waypoint) },
      { label: '§lDelete§r', icon: ICON.remove, run: () => confirmDelete(player, waypoint) },
      { label: 'Back', run: () => open(player) },
    ];
    const response = await forms.show(player, () => {
      const form = new ActionFormData()
        .title(`§l§b${waypoint.name}`)
        .body(`§7${coords(waypoint)} · ${dimensionLabel(waypoint.dimension)}${here}${tracking ? '\n§bTracked' : ''}`);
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

  async function rename(player, waypoint) {
    const response = await forms.show(player, () => new ModalFormData()
      .title('§l§bRename Waypoint')
      .textField(`Name (up to ${NAME_MAX_LENGTH} letters)`, waypoint.name, { defaultValue: waypoint.name })
      .submitButton('Save'));
    if (response && !response.canceled) {
      const [name] = (response.formValues ?? []).filter(value => typeof value === 'string');
      attempt(player, () => waypoints.rename(player.id, waypoint.id, name), '§aRenamed.');
    }
    later(() => openWaypoint(player, waypoint.id));
  }

  async function confirmDelete(player, waypoint) {
    const response = await forms.show(player, () => new MessageFormData()
      .title('§l§cDelete Waypoint?')
      .body(`§fDelete §b${waypoint.name}§f? This cannot be undone.`)
      .button1('§cDelete')
      .button2('Keep'));
    if (response && !response.canceled && response.selection === 0) {
      attempt(player, () => waypoints.remove(player.id, waypoint.id), `Deleted ${waypoint.name}.`);
      later(() => open(player));
      return;
    }
    later(() => openWaypoint(player, waypoint.id));
  }

  return Object.freeze({ open, log });
}
