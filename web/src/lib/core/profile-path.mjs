/**
 * profile-path.mjs — where the web finds the user's `config/profile.yml`.
 *
 * A deliberate mirror of the core's `getProfilePath()` (path-resolver.mjs), not
 * a second design: Turbopack's root is pinned to `web/` and refuses modules
 * outside it (see next.config.mjs), so the
 * core helper cannot be imported here. tests/web-profile-path-parity.test.mjs in
 * the root suite pins the contract below.
 *
 * Coverage: the readers and writers under web/src that route through this
 * helper follow CALLBACK_PROFILE; a scan guard in the root suite fails when a
 * tracked file under web/src builds the path by hand.
 *
 * `CALLBACK_PROFILE` names the profile file directly. Unlike core's
 * getProfilePath(rootDir), where an explicit rootDir beats the env, this
 * signature's first argument is the data root and the env DOES win unless
 * `explicitRoot: true`, because every web call site passes callbackRoot().
 * A caller that states the tree it means passes `explicitRoot: true` and gets
 * `<root>/config/profile.yml`.
 *
 * A blank or whitespace-only value counts as unset. The web anchors relative
 * overrides to the data root. Core scripts run from the code checkout, so
 * coreProfileEnv() passes this resolved path across that cwd boundary. An
 * absolute override is unchanged; explicitRoot still bypasses the override.
 */
import path from "node:path";

function resolveOverride(value, root) {
  return path.resolve(root, value);
}

/**
 * @param {string} root Absolute data root (callbackRoot()).
 * @param {{ explicitRoot?: boolean, env?: Record<string, string | undefined> }} [opts]
 * @returns {string} Absolute path to the profile file.
 */
export function getProfilePath(root, { explicitRoot = false, env = process.env } = {}) {
  const override = explicitRoot ? undefined : env.CALLBACK_PROFILE?.trim();
  return override ? resolveOverride(override, root) : path.join(root, "config", "profile.yml");
}

/**
 * Preserve the web's selected profile when a core child runs from the checkout.
 * @param {string} root Absolute data root.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {NodeJS.ProcessEnv}
 */
export function coreProfileEnv(root, env = process.env) {
  return env.CALLBACK_PROFILE?.trim()
    ? { ...env, CALLBACK_PROFILE: getProfilePath(root, { env }) }
    : { ...env };
}

