// Shared by the i18n tools: reads translatable strings from PHP and parses .po files.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const plugin = path.join(root, 'order-print-station');
export const poFile = path.join(root, 'languages', 'order-print-station-pt_BR.po');
export const moFile = path.join(root, 'languages', 'order-print-station-pt_BR.mo');

function phpFiles(dir) {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) return phpFiles(full);
		return entry.name.endsWith('.php') ? [full] : [];
	});
}

const unescape = (text) => text.replace(/\\'/g, "'").replace(/\\\\/g, '\\');

/** Strings passed to WordPress translation functions, with the text domain. Plurals as in a .mo: 'one\0many'. */
export function extractStrings() {
	const strings = new Set();
	const plural = /\b_n\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'((?:[^'\\]|\\.)*)'\s*,[^;]*?'order-print-station'\s*\)/g;
	const call = /\b(?:__|_e|esc_html__|esc_html_e|esc_attr__|esc_attr_e)\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'order-print-station'\s*\)/g;
	for (const file of phpFiles(plugin)) {
		for (const match of readFileSync(file, 'utf8').matchAll(call)) {
			strings.add(unescape(match[1]));
		}
		for (const match of readFileSync(file, 'utf8').matchAll(plural)) {
			strings.add(`${unescape(match[1])}\0${unescape(match[2])}`);
		}
	}
	return strings;
}

const unquote = (line) => JSON.parse(line.replace(/\\'/g, "'"));

/** Parses a .po file into a Map of msgid to msgstr. The header has an empty msgid. */
export function parsePo(text) {
	const entries = new Map();
	let id = null;
	let str = null;
	let target = null;
	const flush = () => {
		if (id !== null) entries.set(id, str ?? '');
		id = null;
		str = null;
	};
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (line.startsWith('msgid ')) {
			flush();
			id = unquote(line.slice(6));
			target = 'id';
		} else if (line.startsWith('msgid_plural ')) {
			id += `\0${unquote(line.slice(13))}`;
		} else if (line.startsWith('msgstr[')) {
			str = (str === null ? '' : `${str}\0`) + unquote(line.slice(10));
			target = 'str';
		} else if (line.startsWith('msgstr ')) {
			str = unquote(line.slice(7));
			target = 'str';
		} else if (line.startsWith('"')) {
			if (target === 'id') id += unquote(line);
			else if (target === 'str') str += unquote(line);
		}
	}
	flush();
	return entries;
}
