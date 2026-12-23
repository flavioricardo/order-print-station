// Shared E2E plumbing: a real WordPress with WooCommerce on Playground.
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Boots WordPress with WooCommerce and the plugin mounted and activated. */
export async function startWordPress({ port, php = '8.3', wp = 'latest', pluginDir = path.join(root, 'order-print-station') }) {
	const dir = mkdtempSync(path.join(tmpdir(), 'opstation-e2e-'));
	const blueprintPath = path.join(dir, 'blueprint.json');
	writeFileSync(
		blueprintPath,
		JSON.stringify({
			// A blueprint without this silently overrides the --php flag.
			preferredVersions: { php, wp },
			steps: [
				{ step: 'setSiteOptions', options: { permalink_structure: '/%postname%/', blogname: 'E2E Shop', timezone_string: 'America/Sao_Paulo' } },
				{ step: 'installPlugin', pluginData: { resource: 'wordpress.org/plugins', slug: 'woocommerce' }, options: { activate: true } },
				{ step: 'writeFile', path: '/wordpress/wp-content/mu-plugins/opstation-e2e.php', data: "<?php require '/e2e/mu-plugin.php';" },
				{ step: 'activatePlugin', pluginPath: 'order-print-station/order-print-station.php' },
			],
		}),
	);

	// Ten times faster requests. PHP 7.4 in WASM cannot allocate the shared memory.
	const opcache = php === '7.4' ? [] : ['--php-ini', 'opcache.file_cache_only', '0', '--php-ini', 'opcache.max_accelerated_files', '10000', '--php-ini', 'opcache.memory_consumption', '192', '--php-ini', 'opcache.revalidate_freq', '0'];
	const bin = path.join(root, 'node_modules/@wp-playground/cli/wp-playground.js');
	const child = spawn(
		process.execPath,
		[bin, 'server', '--port', String(port), '--php', php, '--wp', wp, '--workers', '4', ...opcache, '--define-bool', 'DISABLE_WP_CRON', 'true', '--define-bool', 'WP_DEBUG', 'true', '--define-bool', 'WP_DEBUG_LOG', 'true', '--define-bool', 'WP_DEBUG_DISPLAY', 'false', '--mount-dir', pluginDir, '/wordpress/wp-content/plugins/order-print-station', '--mount-dir', path.join(root, 'tests/e2e'), '/e2e', '--blueprint', blueprintPath, '--verbosity', 'quiet'],
		{ cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] },
	);
	let log = '';
	child.stdout.on('data', (d) => (log += d));
	child.stderr.on('data', (d) => (log += d));

	const base = `http://127.0.0.1:${port}`;
	const deadline = Date.now() + 300_000;
	let last = '';
	for (;;) {
		if (child.exitCode !== null) throw new Error(`Playground exited early:\n${log}`);
		if (Date.now() > deadline) {
			child.kill();
			throw new Error(`Playground did not start:\n${log}\n${last}`);
		}
		try {
			const res = await fetch(`${base}/?e2e=dump`);
			last = await res.text();
			if (res.ok && JSON.parse(last).wp) break;
		} catch {
			// Not listening yet.
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	return { base, stop: () => child.kill(), log: () => log };
}

/** Logs in over HTTP and returns a REST client for that user. */
export async function restClient(base, user, password) {
	const jar = new Map();
	const keep = (res) => {
		for (const c of res.headers.getSetCookie()) {
			const [pair] = c.split(';');
			const at = pair.indexOf('=');
			jar.set(pair.slice(0, at), pair.slice(at + 1));
		}
	};
	const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
	keep(await fetch(`${base}/wp-login.php`));
	const res = await fetch(`${base}/wp-login.php`, {
		method: 'POST',
		redirect: 'manual',
		headers: { Cookie: cookie(), 'Content-Type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams({ log: user, pwd: password, testcookie: '1', 'wp-submit': 'Log In' }),
	});
	keep(res);
	if (res.status !== 302) throw new Error(`Login as ${user} failed (${res.status})`);
	const nonce = await (await fetch(`${base}/wp-admin/admin-ajax.php?action=rest-nonce`, { headers: { Cookie: cookie() } })).text();
	return async (route, body = {}, method = 'POST') => {
		const r = await fetch(`${base}/wp-json/order-print-station/v1${route}`, {
			method,
			headers: { Cookie: cookie(), 'X-WP-Nonce': nonce, 'Content-Type': 'application/json' },
			body: method === 'GET' ? undefined : JSON.stringify(body),
		});
		const text = await r.text();
		let json = null;
		try {
			json = JSON.parse(text);
		} catch {
			json = { invalid_json: text.slice(0, 500) };
		}
		return { status: r.status, body: json, headers: r.headers };
	};
}

/** Tiny assertion collector: keeps going so one run shows every failure. */
export function checker() {
	let passed = 0;
	const failures = [];
	return {
		eq(actual, expected, label) {
			const a = JSON.stringify(actual);
			const e = JSON.stringify(expected);
			if (a === e) {
				passed++;
			} else {
				failures.push(label);
				console.log(`FAIL ${label}\n  expected: ${e}\n  actual:   ${a}`);
			}
		},
		ok(value, label) {
			this.eq(Boolean(value), true, label);
		},
		section(name) {
			console.log(`-- ${name}`);
		},
		finish() {
			console.log(`\nE2E: ${passed} passed, ${failures.length} failed`);
			return failures.length === 0;
		},
	};
}
