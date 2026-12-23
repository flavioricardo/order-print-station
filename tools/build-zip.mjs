// Packs the last commit plus the built scripts. Git makes the zip, so nothing
// uncommitted or ignored gets in by accident.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStation } from './build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

if (git('status', '--porcelain', '--', 'order-print-station').trim()) {
	console.error('Commit the changes in order-print-station/ first: the zip is made from the last commit.');
	process.exit(1);
}
await buildStation();
mkdirSync(path.join(root, 'build'), { recursive: true });
git(
	'archive', '--format=zip', '-o', 'build/order-print-station.zip',
	'--prefix=order-print-station/assets/',
	'--add-file=order-print-station/assets/station.js',
	'--add-file=order-print-station/assets/ticker-worker.js',
	'--prefix=order-print-station/',
	'HEAD:order-print-station',
);
console.log('build/order-print-station.zip');
