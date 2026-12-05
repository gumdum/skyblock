// Empties a player for Start Over: inventory, armour and off hand, experience, and ender chest, and
// gives them a fresh body: status effects cleared, fire out, full hunger and health (Gumdum,
// 2026-12-05: new islands should not start hungry or hurt). Each part is attempted on its own so
// one failure never leaves the rest untouched.

const ARMOUR_SLOTS = ['Head', 'Chest', 'Legs', 'Feet', 'Offhand'];
export const ENDER_CHEST_SLOTS = 27;

export function createFreshStart({ log }) {
  function attempt(player, label, action) {
    try {
      action();
      return true;
    } catch (error) {
      log?.warn(`Start Over: could not clear ${label} for ${player.name}: ${error}`);
      return false;
    }
  }

  return Object.freeze({
    // Returns which parts were cleared.
    wipe(player) {
      const cleared = {
        inventory: attempt(player, 'the inventory', () => player.getComponent('minecraft:inventory').container.clearAll()),
        armour: attempt(player, 'armour', () => {
          const equipment = player.getComponent('minecraft:equippable');
          for (const slot of ARMOUR_SLOTS) {
            equipment.setEquipment(slot, undefined);
          }
        }),
        experience: attempt(player, 'experience', () => player.resetLevel()),
        // Effects first, so a hunger or poison effect does not undo the rest.
        effects: attempt(player, 'status effects', () => {
          for (const effect of player.getEffects()) {
            player.removeEffect(effect.typeId);
          }
          player.extinguishFire?.();
        }),
        hunger: attempt(player, 'hunger', () => {
          const hunger = player.getComponent('minecraft:player.hunger');
          if (!hunger) {
            // Without the attribute components, a moment of Saturation fills hunger and saturation.
            player.addEffect('saturation', 1, { amplifier: 255, showParticles: false });
            return;
          }
          hunger.resetToMaxValue();
          player.getComponent('minecraft:player.saturation')?.resetToDefaultValue();
          player.getComponent('minecraft:player.exhaustion')?.resetToDefaultValue();
        }),
        health: attempt(player, 'health', () => player.getComponent('minecraft:health').resetToMaxValue()),
        enderChest: attempt(player, 'the ender chest', () => {
          // Every slot is tried even if one fails; only a chest where nothing worked is reported.
          let succeeded = 0;
          for (let slot = 0; slot < ENDER_CHEST_SLOTS; slot += 1) {
            try {
              succeeded += player.runCommand(`replaceitem entity @s slot.enderchest ${slot} air`)?.successCount ? 1 : 0;
            } catch {
              // Counted as not succeeded.
            }
          }
          if (succeeded === 0) {
            throw new Error('replaceitem reported no success for any slot');
          }
        }),
      };
      return cleared;
    },
  });
}
