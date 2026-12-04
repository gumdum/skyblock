// Lighting the stronghold's End portal. Bedrock only lights a portal when a player puts the last
// eye into a frame it generated itself, so the add-on watches the ring and lights it when all
// twelve frames hold an eye.

// eyes: one boolean (or null where unknown) per frame, in the ring's order.
export function isRingComplete(eyes) {
  return Array.isArray(eyes) && eyes.length === 12 && eyes.every(eye => eye === true);
}

export function portalSteps(ring) {
  return [{ op: 'fill', from: ring.inner.min, to: ring.inner.max, block: 'minecraft:end_portal' }];
}

export function isRingFrame(ring, location) {
  return ring.frames.some(frame => frame.at.x === Math.floor(location.x) && frame.at.y === Math.floor(location.y) && frame.at.z === Math.floor(location.z));
}
