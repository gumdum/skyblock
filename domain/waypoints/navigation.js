// Which way to turn and how far to go: the waypoint tracker's reading.
// Minecraft yaw: 0 faces south (+z), 90 faces west (-x); turning right increases it.

export const ARRIVED_DISTANCE = 4;
// Eight arrows relative to where the player faces, clockwise from straight ahead.
export const ARROWS = Object.freeze(['↑', '↗', '→', '↘', '↓', '↙', '←', '↖']);

export function horizontalDistance(from, to) {
  return Math.hypot(to.x + 0.5 - from.x, to.z + 0.5 - from.z);
}

export function relativeBearing({ from, yaw, to }) {
  const dx = to.x + 0.5 - from.x;
  const dz = to.z + 0.5 - from.z;
  const targetYaw = (Math.atan2(-dx, dz) * 180) / Math.PI;
  let relative = (targetYaw - Number(yaw || 0)) % 360;
  if (relative > 180) {
    relative -= 360;
  } else if (relative <= -180) {
    relative += 360;
  }
  return relative;
}

export function arrowFor(relative) {
  const index = ((Math.round(relative / 45) % 8) + 8) % 8;
  return ARROWS[index];
}

// position/yaw/dimension describe the player; waypoint is the tracked spot.
export function trackerReading({ position, yaw, dimension, waypoint }) {
  if (!waypoint) {
    return null;
  }
  if (dimension !== waypoint.dimension) {
    return { waypoint, sameDimension: false, arrived: false, distance: null, arrow: null, height: null };
  }
  const distance = horizontalDistance(position, waypoint);
  return {
    waypoint,
    sameDimension: true,
    arrived: distance <= ARRIVED_DISTANCE,
    distance: Math.round(distance),
    arrow: arrowFor(relativeBearing({ from: position, yaw, to: waypoint })),
    height: Math.round(waypoint.y - Math.floor(position.y)),
  };
}
