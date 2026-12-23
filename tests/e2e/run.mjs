// Runs the named suites, or all of them, against one real WordPress.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { checker, restClient, root, startWordPress } from './harness.mjs';

const all = ['boot', 'queue', 'intake', 'ticket', 'rest', 'admin', 'render', 'station', 'diagnose'];
const known = all.filter((name) => existsSync(path.join(root, `tests/e2e/suites/${name}.mjs`)));
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : known;
const t = checker();
// Booting takes minutes: `npm run e2e:serve` keeps one server up and E2E_BASE points here.
const wp = process.env.E2E_BASE ? { base: process.env.E2E_BASE, stop() {}, log: () => '' } : await startWordPress({ port: Number(process.env.E2E_PORT ?? 9441), php: process.env.E2E_PHP ?? '8.3', ...(process.env.E2E_PLUGIN_DIR ? { pluginDir: process.env.E2E_PLUGIN_DIR } : {}) });
const { base } = wp;

const control = async (name, body = {}) => {
	const res = await fetch(`${base}/?e2e=${name}`, { method: 'POST', body: JSON.stringify(body) });
	const text = await res.text();
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(`Control ${name} returned ${res.status}:\n${text.slice(0, 1500)}\n--- server log ---\n${wp.log().slice(-1500)}`);
	}
};

let browser;
let admin;
const ctx = {
	t,
	/** PHP 7.4 in WASM has no opcode cache: requests take seconds. Multiplies time limits. */
	slow: process.env.E2E_PHP === '7.4' ? 4 : 1,
	base,
	control,
	/** Calls a static method of a plugin class. */
	call: async (cls, method, ...args) => {
		const out = await control('call', { class: cls, method, args });
		if (out.error) throw new Error(`${cls}::${method} threw: ${out.error}`);
		return out.result;
	},
	api: async (...args) => (admin ??= await restClient(base, 'admin', 'password'))(...args),
	client: (user, password) => restClient(base, user, password),
	browser: async () => {
		if (!browser) {
			const { chromium } = await import('playwright');
			browser = await chromium.launch({ channel: 'chrome', headless: true });
		}
		return browser;
	},
	login: async (context) => {
		const page = await context.newPage();
		await page.goto(`${base}/wp-login.php`);
		await page.fill('#user_login', 'admin');
		await page.fill('#user_pass', 'password');
		await Promise.all([page.waitForURL(/wp-admin/, { waitUntil: 'commit', timeout: 90_000 }), page.click('#wp-submit')]);
		return page;
	},
};

let crashed = false;
try {
	// Playground installs WooCommerce without the order tables every new shop has.
	const hpos = process.env.E2E_HPOS !== 'no';
	await control('hpos', { on: hpos });
	// A server kept up between runs collects hundreds of orders.
	await control('clear-orders');
	await control('clear-log');
	const dump = await control('dump');
	console.log(`PHP ${dump.php}, WordPress ${dump.wp}, WooCommerce ${dump.wc}, orders in ${dump.hpos ? 'their own tables (HPOS)' : 'posts'}`);
	t.eq(dump.hpos, hpos, 'orders are stored where this run says');
	t.ok(dump.php.startsWith(process.env.E2E_PHP ?? '8.3'), 'running on the requested PHP');
	for (const name of wanted) {
		t.section(name);
		await control('reset');
		const suite = await import(`./suites/${name}.mjs`);
		await suite.default(ctx);
		t.eq((await control('dump')).debug_log, '', `${name}: nothing from the plugin in debug.log`);
	}
} catch (error) {
	crashed = true;
	console.log(error.stack ?? error);
} finally {
	await browser?.close();
	wp.stop();
}
process.exit(t.finish() && !crashed ? 0 : 1);
