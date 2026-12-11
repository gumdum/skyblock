// Felling a tree: after a player's chop went through (island protection had its say first), ask
// the domain whether it may fell and which logs belong to the tree, let the axe pay, then fell
// what it paid for and wear the axe.
import { requireLumberjackPorts } from '../../ports/lumberjack-ports.js';
import { findTree, mayFell } from '../../../domain/lumberjack/tree-felling.js';
import { durabilityBudget, payForLogs } from '../../../domain/lumberjack/axe-wear.js';

export const FellOutcome = Object.freeze({
  FELLED: 'felled',         // the whole tree came down
  WORN: 'worn',             // the axe paid for only part of it (or none)
  NOT_A_TREE: 'not_a_tree', // no logs above, or no natural leaves on them
  NO_AXE: 'no_axe',         // the chop broke the axe, or it left the hand
});

export function createLumberjack(ports) {
  const { forest, woodcutter, axes, random } = requireLumberjackPorts(ports);
  const counts = { chops: 0, trees: 0, logs: 0, worn: 0 };

  // chop: { playerId, dimensionId, position, brokenTypeId, toolTypeId, sneaking }
  function chopped(chop) {
    const allowed = mayFell(chop);
    if (!allowed.allowed) {
      return { outcome: allowed.reason, felled: 0, damage: 0 };
    }
    counts.chops += 1;
    const tree = findTree({
      origin: chop.position,
      logTypeId: chop.brokenTypeId,
      dimensionId: chop.dimensionId,
      blockAt: position => forest.blockAt(chop.dimensionId, position),
    });
    if (!tree.isTree) {
      return { outcome: FellOutcome.NOT_A_TREE, felled: 0, damage: 0 };
    }
    const axe = axes.held(chop.playerId);
    if (!axe) {
      return { outcome: FellOutcome.NO_AXE, felled: 0, damage: 0 };
    }
    const budget = durabilityBudget({ damage: axe.damage, max: axe.max });
    const paid = payForLogs({ logs: tree.logs.length, budget, unbreaking: axe.unbreaking, random });
    const felled = paid.felled > 0 ? woodcutter.fell(chop.dimensionId, tree.logs.slice(0, paid.felled)) : 0;
    if (paid.damage > 0) {
      axes.wear(chop.playerId, paid.damage);
    }
    const whole = paid.felled === tree.logs.length;
    counts.trees += 1;
    counts.logs += felled;
    counts.worn += whole ? 0 : 1;
    return { outcome: whole ? FellOutcome.FELLED : FellOutcome.WORN, felled, damage: paid.damage };
  }

  return Object.freeze({ chopped, describe: () => ({ ...counts }) });
}
