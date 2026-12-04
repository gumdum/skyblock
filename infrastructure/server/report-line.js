// Writes one structured line per gameplay event to the server log. The Skyblock Herald reads
// these lines from the journal; the add-on itself never talks to the network.

export const REPORT_PREFIX = 'GUMDUM_SKYBLOCK_REPORT';
export const REPORT_VERSION = 1;

export function formatReport(event) {
  return `${REPORT_PREFIX} v=${REPORT_VERSION} ${JSON.stringify(event)}`;
}

export function createConsoleReporter({ console: output = globalThis.console } = {}) {
  return Object.freeze({
    report(event) {
      try {
        output.log(formatReport(event));
      } catch {}
    },
  });
}

export function createConsoleLog({ console: output = globalThis.console, prefix = '[Gumdum Skyblock]' } = {}) {
  return Object.freeze({
    info: text => output.log(`${prefix} ${text}`),
    warn: text => output.warn(`${prefix} ${text}`),
  });
}
