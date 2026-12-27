// engine/lib/releases.mjs: which releases of Callback there are.
//
// Imports nothing that npm brings, so setup.mjs can use it before the parts are there.

/** What asks git for them. It asks the place this copy came from, which can be a fork. */
export const RELEASES = ['ls-remote', '--quiet', '--tags', '--sort=-v:refname'];

/** The newest release in what git answered, or null when there is none: its version, and the commit it stands on. A release is v and numbers with dots between them. */
export function newestIn(answer) {
  const tags = answer.split('\n').map((line) => line.split('\t')).filter(([, name]) => /^refs\/tags\/v\d+(\.\d+)*(\^\{\})?$/.test(name));
  if (!tags.length) return null;
  // A signed tag is a thing of its own. The line that ends in ^{} has the commit it stands on.
  const name = tags[0][1].replace('^{}', '');
  return { version: name.slice('refs/tags/v'.length), commit: (tags.find(([, on]) => on === `${name}^{}`) ?? tags[0])[0] };
}
