// Node module hook: resolves the Bedrock script modules to the in-memory fake.
const FAKE = new URL('./fake-minecraft.mjs', import.meta.url).href;

export async function resolve(specifier, context, next) {
  if (specifier === '@minecraft/server' || specifier === '@minecraft/server-ui') {
    return { url: FAKE, shortCircuit: true };
  }
  return next(specifier, context);
}
