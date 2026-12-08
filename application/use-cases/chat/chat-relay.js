// Chat relay use case: a player's chat line becomes a "chat" report line, which the Skyblock
// Herald posts to the Discord chat channel. The add-on itself never talks to the network.
import { relayableChat, admitChat } from '../../../domain/chat/chat-relay.js';
import { requirePorts } from '../../ports/ports.js';

export function createChatRelay(ports) {
  requirePorts(ports, ['reporter', 'time']);
  const { reporter, time } = ports;
  const recentByPlayer = new Map();

  function playerChatted({ playerId, playerName, message, direct = false }) {
    const text = relayableChat({ message, direct });
    if (!text || !playerName) {
      return false;
    }
    const { admitted, recent } = admitChat(recentByPlayer.get(playerId), time.now());
    recentByPlayer.set(playerId, recent);
    if (!admitted) {
      return false;
    }
    reporter.report({ event: 'chat', name: playerName, message: text });
    return true;
  }

  function playerLeft(playerId) {
    recentByPlayer.delete(playerId);
  }

  return Object.freeze({ playerChatted, playerLeft });
}
