// Slash commands. Registered at startup; they run once the world has loaded.

export function registerCommands({ system, CommandPermissionLevel, CustomCommandStatus, getRuntime }) {
  system.beforeEvents.startup.subscribe(({ customCommandRegistry }) => {
    const command = (name, description, run) => {
      customCommandRegistry.registerCommand(
        { name, description, permissionLevel: CommandPermissionLevel.Any, cheatsRequired: false },
        origin => {
          const player = origin.sourceEntity;
          const runtime = getRuntime();
          if (player?.typeId !== 'minecraft:player' || !runtime) {
            return { status: CustomCommandStatus.Failure, message: 'Players only, once the world has loaded.' };
          }
          system.run(() => run(runtime, player));
          return { status: CustomCommandStatus.Success };
        },
      );
    };

    command('skyblock:book', 'Get a new Gumdum Realm Book', (runtime, player) => {
      runtime.book.ensure(player);
      runtime.forms.openBook(player);
    });
    command('skyblock:home', 'Teleport to your home island (Survival only)', (runtime, player) => runtime.goHome(player));
    command('skyblock:hardcore', 'Go Hardcore: one life per archipelago, no way back', (runtime, player) => runtime.forms.confirmHardcore(player, false));
  });
}
