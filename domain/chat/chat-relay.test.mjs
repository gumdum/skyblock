import test from 'node:test';
import assert from 'node:assert/strict';

import { relayableChat, admitChat, CHAT_RELAY_MAX_LENGTH, CHAT_BURST_LIMIT, CHAT_BURST_WINDOW_MS } from './chat-relay.js';
import { createChatRelay } from '../../application/use-cases/chat/chat-relay.js';
import { registerChatEvents } from '../../presentation/events/chat-events.js';

test('ordinary chat is relayed as one clean line', () => {
  assert.equal(relayableChat({ message: '  §aanyone\n got   sand? ' }), 'anyone got sand?');
});

test('whispers and empty lines stay in the game', () => {
  assert.equal(relayableChat({ message: 'psst', direct: true }), null);
  assert.equal(relayableChat({ message: ' §c \n ' }), null);
  assert.equal(relayableChat({ message: undefined }), null);
});

test('long lines are cut to the relay length', () => {
  const text = relayableChat({ message: 'x'.repeat(2000) });
  assert.equal(text.length, CHAT_RELAY_MAX_LENGTH);
  assert.ok(text.endsWith('…'));
});

test('a burst beyond the limit stays in the game until the window passes', () => {
  let recent = [];
  for (let i = 0; i < CHAT_BURST_LIMIT; i += 1) {
    const result = admitChat(recent, 1000 + i);
    assert.equal(result.admitted, true);
    recent = result.recent;
  }
  assert.equal(admitChat(recent, 1000 + CHAT_BURST_LIMIT).admitted, false);
  assert.equal(admitChat(recent, 1000 + CHAT_BURST_WINDOW_MS).admitted, true);
});

function relayWith(now = 0) {
  const reports = [];
  const clock = { at: now };
  const relay = createChatRelay({ reporter: { report: event => reports.push(event) }, time: { now: () => clock.at } });
  return { relay, reports, clock };
}

test('the relay writes a chat report with the player name', () => {
  const { relay, reports } = relayWith();
  assert.equal(relay.playerChatted({ playerId: '1', playerName: 'Pat', message: 'hi all' }), true);
  assert.deepEqual(reports, [{ event: 'chat', name: 'Pat', message: 'hi all' }]);
});

test('the burst limit is per player and leaving clears it', () => {
  const { relay, reports } = relayWith();
  for (let i = 0; i < CHAT_BURST_LIMIT + 2; i += 1) {
    relay.playerChatted({ playerId: '1', playerName: 'Pat', message: `line ${i}` });
  }
  relay.playerChatted({ playerId: '2', playerName: 'Sam', message: 'me too' });
  assert.equal(reports.filter(r => r.name === 'Pat').length, CHAT_BURST_LIMIT);
  assert.equal(reports.filter(r => r.name === 'Sam').length, 1);
  relay.playerLeft('1');
  assert.equal(relay.playerChatted({ playerId: '1', playerName: 'Pat', message: 'back' }), true);
});

test('the relay refuses missing ports at wiring time', () => {
  assert.throws(() => createChatRelay({ reporter: { report() {} } }));
});

function fakeWorld({ withChat = true } = {}) {
  const handlers = {};
  const signal = name => ({ subscribe: handler => { handlers[name] = handler; } });
  const afterEvents = { playerLeave: signal('playerLeave') };
  if (withChat) {
    afterEvents.chatSend = signal('chatSend');
  }
  return { world: { afterEvents }, handlers };
}

test('chat events feed the relay and targeted lines count as direct', () => {
  const { world, handlers } = fakeWorld();
  const calls = [];
  const relay = { playerChatted: call => calls.push(call), playerLeft: id => calls.push({ left: id }) };
  assert.equal(registerChatEvents({ world, relay }), true);
  handlers.chatSend({ sender: { id: '1', name: 'Pat' }, message: 'hi' });
  handlers.chatSend({ sender: { id: '1', name: 'Pat' }, message: 'psst', targets: [{ id: '2' }] });
  handlers.playerLeave({ playerId: '1' });
  assert.deepEqual(calls, [
    { playerId: '1', playerName: 'Pat', message: 'hi', direct: false },
    { playerId: '1', playerName: 'Pat', message: 'psst', direct: true },
    { left: '1' },
  ]);
});

test('without the beta chat event nothing is registered', () => {
  const { world, handlers } = fakeWorld({ withChat: false });
  assert.equal(registerChatEvents({ world, relay: {} }), false);
  assert.deepEqual(Object.keys(handlers), []);
});
