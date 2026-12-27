// Every CV design that ships, the ones in a folder of their own included.
import { basename, dirname, join } from 'node:path';
import { listTree } from '../../engine/lib/walk-tree.mjs';

const TEMPLATES = join(import.meta.dirname, '..', '..', 'templates');

/** @type {{name: string, path: string, pack: string|null}[]} `pack` is the folder a design has to itself. */
export const SHIPPED_DESIGNS = listTree(TEMPLATES, { match: /cv-template[^/\\]*\.html$/ }).sort().map((path) => ({
  name: basename(path, '.html'),
  path,
  pack: dirname(path) === TEMPLATES ? null : basename(dirname(path)),
}));
