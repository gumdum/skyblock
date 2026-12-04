// Sends companion-contract script events. Bedrock delivers them to every loaded behavior pack.

export const SCRIPT_EVENT_MESSAGE_LIMIT = 2048;

export function createCompanionBus({ system, log }) {
  return Object.freeze({
    publish(route, payload) {
      const message = typeof payload === 'string' ? payload : JSON.stringify(payload);
      if (message.length > SCRIPT_EVENT_MESSAGE_LIMIT) {
        log?.warn(`Not sending ${route}: ${message.length} characters is over the script event limit.`);
        return false;
      }
      try {
        system.sendScriptEvent(route, message);
        return true;
      } catch (error) {
        log?.warn(`Could not send ${route}: ${error}`);
        return false;
      }
    },
  });
}
