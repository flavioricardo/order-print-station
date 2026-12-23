// Bundles the station into the plugin. Not minified: WordPress.org reviews it.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const plugin = path.join(root, 'order-print-station');
const license = readFileSync(path.join(root, 'node_modules/@point-of-sale/receipt-printer-encoder/LICENSE'), 'utf8').trim();

export const buildStation = () => Promise.all([
	build({
		entryPoints: [path.join(plugin, 'src/main.js')],
		outfile: path.join(plugin, 'assets/station.js'),
		bundle: true,
		format: 'iife',
		target: 'es2020',
		charset: 'utf8',
		legalComments: 'inline',
		banner: { js: `/*\nBuilt from src/ with esbuild. Includes @point-of-sale/receipt-printer-encoder:\n\n${license}\n*/` },
	}),
	build({
		entryPoints: [path.join(plugin, 'src/ticker-worker.js')],
		outfile: path.join(plugin, 'assets/ticker-worker.js'),
		target: 'es2020',
	}),
]);

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildStation();
