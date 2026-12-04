// Shows a form, retrying while the player is busy (loading screen, chat open, another form).

const RETRY_TICKS = 20;
const MAX_RETRIES = 30;

export function createFormRunner({ system, log }) {
  async function show(player, buildForm, attempt = 0) {
    let response;
    try {
      response = await buildForm().show(player);
    } catch (error) {
      log.warn(`Form could not open for ${player?.name}: ${error}`);
      return null;
    }
    if (response.canceled && response.cancelationReason === 'UserBusy' && attempt < MAX_RETRIES) {
      return new Promise(resolve => {
        system.runTimeout(() => {
          if (!player?.isValid) {
            resolve(null);
            return;
          }
          show(player, buildForm, attempt + 1).then(resolve);
        }, RETRY_TICKS);
      });
    }
    return response;
  }

  return Object.freeze({ show });
}
