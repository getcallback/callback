/**
 * Where config/profile.yml is, or the file that CALLBACK_PROFILE names. It does what getProfilePath() of engine/path-resolver.mjs
 * does, which web/ cannot import (see next.config.mjs), and tests/web-profile-path-parity.test.mjs holds the two together.
 */
import path from "node:path";

/**
 * An override that is not a whole path starts at the data root, because the app itself runs in web/.
 * @param {string} root Absolute data root (callbackRoot()).
 * @param {{ env?: Record<string, string | undefined> }} [opts]
 * @returns {string} Absolute path to the profile file.
 */
export function getProfilePath(root, { env = process.env } = {}) {
  const override = env.CALLBACK_PROFILE?.trim();
  return override ? path.resolve(root, override) : path.join(root, "config", "profile.yml");
}

/**
 * A core child runs in the checkout, where a relative override would lead to another file.
 * @param {string} root Absolute data root.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {NodeJS.ProcessEnv}
 */
export function coreProfileEnv(root, env = process.env) {
  return env.CALLBACK_PROFILE?.trim()
    ? { ...env, CALLBACK_PROFILE: getProfilePath(root, { env }) }
    : { ...env };
}

