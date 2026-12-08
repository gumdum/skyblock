// Bedrock chat events for the chat relay. Returns false when this game has no chat event.
export function registerChatEvents({ world, relay }) {
  const chatSend = world.afterEvents?.chatSend;
  if (!chatSend) {
    return false;
  }
  chatSend.subscribe(event => {
    const sender = event.sender;
    relay.playerChatted({
      playerId: sender?.id,
      playerName: sender?.name,
      message: event.message,
      direct: Array.isArray(event.targets) && event.targets.length > 0,
    });
  });
  world.afterEvents.playerLeave?.subscribe(event => relay.playerLeft(event.playerId));
  return true;
}
