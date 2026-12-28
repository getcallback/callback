// Where a package of the core is installed, as Node would find it from a folder of the core.
//
// Not `<core>/node_modules`: a git worktree often has none of its own, and Node walks up into the main checkout's. A link
// to it would point nowhere, and the copied module would then test its fallback. Walked by hand, because a package's
// `exports` can refuse `require.resolve('<pkg>/package.json')`. Same rule as findInstalledPackage() in tests/helpers.mjs.
import fs from "node:fs";
import path from "node:path";

/**
 * @param {string} pkg - Package name, scoped names included (`@scope/name`).
 * @param {string} fromDir - Directory the lookup starts from (the core checkout).
 * @returns {string | null} The package directory, or null when it is not installed.
 */
export function findCorePackage(pkg, fromDir) {
  let dir = path.resolve(fromDir);
  for (;;) {
    if (path.basename(dir) !== "node_modules") {
      const candidate = path.join(dir, "node_modules", pkg);
      if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Copy an installed package into `dest` with the packages it depends on, because a copy resolves its imports from where
 * it now sits. Each dependency goes in the copy's own node_modules. One installed nowhere is skipped: the original could
 * not load it either. `chain` stops a dependency cycle.
 *
 * @param {string} source - The installed package directory.
 * @param {string} dest - Where the copy goes.
 * @param {Set<string>} [chain] - Real paths of the packages being copied above this one.
 */
function copyPackageWithDependencies(source, dest, chain = new Set()) {
  // The real directory: copying a link would make the very link that could not be made.
  const real = fs.realpathSync(source);
  fs.cpSync(real, dest, { recursive: true });
  const within = new Set(chain).add(real);
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(real, "package.json"), "utf-8"));
  } catch {
    return;
  }
  // Peers too: npm installs them beside the package, where a copy does not find them.
  for (const name of Object.keys({ ...manifest.peerDependencies, ...manifest.optionalDependencies, ...manifest.dependencies })) {
    const installed = findCorePackage(name, real);
    if (installed === null) continue;
    const depReal = fs.realpathSync(installed);
    if (depReal.startsWith(real + path.sep) || within.has(depReal)) continue;
    copyPackageWithDependencies(depReal, path.join(dest, "node_modules", name), within);
  }
}

/**
 * Make one core package importable from `sandboxDir`. A link is enough where one can be made: Node resolves the linked
 * package's own imports from its real location. Otherwise it is copied with its dependencies. 'junction' is the link that
 * Windows allows without Developer Mode, and is ignored elsewhere.
 *
 * @param {string} sandboxDir - Directory the copied core module lives in.
 * @param {string} pkg - Package the copied module imports.
 * @param {string} fromDir - The core checkout the package is resolved for.
 * @param {{ link?: (target: string, path: string, type: string) => void }} [options] - `link`: a test passes one that
 *   throws, to try the copy.
 * @returns {string} Path to the package inside the sandbox.
 * @throws {Error} When the package is not installed anywhere Node would look.
 */
export function linkCorePackage(sandboxDir, pkg, fromDir, { link = fs.symlinkSync } = {}) {
  const source = findCorePackage(pkg, fromDir);
  if (source === null) {
    throw new Error(`${pkg} is not installed in any node_modules from ${fromDir} upward`);
  }
  const dest = path.join(sandboxDir, "node_modules", pkg);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    link(source, dest, "junction");
  } catch {
    copyPackageWithDependencies(source, dest);
  }
  return dest;
}
