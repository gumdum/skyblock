// Experience points for a player, when they are online.
export function createExperiencePoints({ world }) {
  return Object.freeze({
    give(playerId, points) {
      const player = world.getPlayers().find(candidate => candidate.id === playerId);
      if (!player || !(points > 0)) {
        return false;
      }
      player.addExperience(points);
      return true;
    },
  });
}
