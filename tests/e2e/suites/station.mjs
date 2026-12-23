import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../harness.mjs';

const fake = readFileSync(path.join(root, 'tests/e2e/fake-printer.js'), 'utf8');
const shots = path.join(root, '.superpowers/shots');
mkdirSync(shots, { recursive: true });

export default async function ({ t, base, control, call, browser, login, slow }) {
	const url = `${base}/wp-admin/admin.php?page=order-print-station`;
	const now = () => Math.floor(Date.now() / 1000);
	const outside = new Set();
	const context = async () => {
		const c = await (await browser()).newContext();
		c.setDefaultTimeout(30_000 * slow);
		await c.addInitScript(fake);
		c.on('request', (r) => { if (!r.url().startsWith(base) && /^http/.test(r.url()) && !r.url().startsWith('https://secure.gravatar.com/')) /* WordPress's own avatars */ outside.add(r.url()); });
		(await login(c)).close();
		return c;
	};
	const open = async (c) => {
		const page = await c.newPage();
		await page.goto(url);
		return page;
	};
	const key = (page, k) => page.locator(`[data-key="${k}"]`);
	const start = async (page) => {
		await key(page, 'start').click();
		await page.locator('.opstation-status.is-good').waitFor();
	};
	const printed = (page) => page.evaluate(() => window.__printer.jobs);
	const until = async (page, fn, arg, timeout = 30_000) => page.waitForFunction(fn, arg, { timeout: timeout * slow, polling: 100 }).then(() => true, () => false);
	const count = (page, n, timeout) => until(page, (n) => window.__printer.jobs.length >= n, n, timeout);
	const row = (page, id) => page.locator('.opstation-job', { hasText: `#${id}` }).first();
	const order = async (body = { status: 'processing' }) => (await control('order', body)).id;
	const live = async () => call('Settings', 'update', { auto: true }, now() - 5);

	const c1 = await context();

	t.section('station: first visit');
	const fresh = await c1.newPage();
	await fresh.addInitScript(() => localStorage.setItem('opstation-device', '{"method":""}'));
	await fresh.goto(url);
	await fresh.getByText('Choose how it prints').waitFor();
	t.eq(await key(fresh, 'start').count(), 0, 'says what to do first, instead of a button that does nothing');
	await key(fresh, 'method-bluetooth').check();
	await key(fresh, 'start').waitFor();
	t.ok(await fresh.getByText('Not printing yet').isVisible(), 'and the next steps stay until it starts');
	t.ok(await fresh.evaluate(() => Boolean(document.querySelector('.opstation-panel').compareDocumentPosition(document.querySelector('.opstation-jobs')) & 4)), 'the settings come before the queue until then');
	await fresh.close();

	t.section('station: a new order');
	let page = await open(c1);
	await page.locator('.opstation-empty').waitFor();
	await start(page);
	await page.getByText('Automatic printing is off').waitFor();
	t.ok(true, 'started with automatic printing off, it says that orders will not print');
	await key(page, 'turn-on').click();
	await page.getByText('Automatic printing is off').waitFor({ state: 'detached' });
	t.ok(await key(page, 'auto').isChecked(), 'and turns it on with one click');
	t.ok(await page.getByText('Keep this page open').isVisible(), 'says that the page has to stay open');
	const id = await order();
	t.ok(await count(page, 1, 15_000), 'prints within 15 s');
	t.ok((await printed(page))[0].includes(`#${id}`), 'the ticket has the order number');
	await row(page, id).getByText('Sent to printer').waitFor();
	await page.reload();
	await start(page);
	await page.waitForTimeout(11_000);
	t.eq((await printed(page)).length, 0, 'reloading does not print again');

	t.section('station: reprint');
	await key(page, `reprint-${(await call('Queue', 'visible', now()))[0].id}`).click();
	t.ok(await count(page, 1), 'reprints');
	t.ok((await printed(page))[0].includes('REPRINT'), 'and says so on paper');

	t.section('station: a drop in the middle');
	await page.evaluate(() => { window.__printer.failAfter = 2; });
	const half = await order();
	t.ok(await count(page, 2, 40_000), 'comes back by itself');
	const last = (await printed(page)).at(-1);
	t.ok(last.includes(`#${half}`) && last.includes('POSSIBLE DUPLICATE'), 'marked as a possible duplicate');

	t.section('station: three failures');
	await page.evaluate(() => { const p = window.__printer; p.failAfter = 0; const timer = setInterval(() => { p.failAfter ??= 0; }, 1); p.stop = () => { clearInterval(timer); p.failAfter = null; }; });
	const bad = await order();
	await row(page, bad).getByText('NOT PRINTED').waitFor({ timeout: 60_000 * slow });
	t.eq(await row(page, bad).getAttribute('class'), 'opstation-job is-failed', 'NOT PRINTED after the third');
	await page.screenshot({ path: path.join(shots, 'failed-1280.png') });
	const announced = await page.locator('.opstation [aria-live]').textContent();
	t.ok(announced.includes(`#${bad}`) && announced.includes('NOT PRINTED'), 'announced to screen readers');
	await page.evaluate(() => window.__printer.stop());
	const newer = await order();
	await row(page, newer).getByText('Sent to printer').waitFor({ timeout: 20_000 * slow });
	t.ok((await page.locator('.opstation-job').first().textContent()).includes(`#${bad}`), 'stays on top when newer orders arrive');
	const before = (await printed(page)).length;
	await row(page, bad).getByRole('button', { name: 'Try again' }).click();
	t.ok(await count(page, before + 1), 'Try again prints it');

	t.section('station: no printer, no Printed');
	await page.evaluate(() => { window.__printer.down = true; window.__printer.drop(); });
	await page.getByText('The printer is not connected').waitFor();
	const waiting = await order();
	await row(page, waiting).waitFor({ timeout: 20_000 * slow });
	t.ok((await row(page, waiting).textContent()).includes('Waiting'), 'the order waits');
	await page.setViewportSize({ width: 1280, height: 500 });
	await key(page, 'panel').click();
	await key(page, 'not-listed').click();
	t.ok(await until(page, () => { const r = document.querySelector('.opstation-test').getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight; }), 'the answer to a button in the settings comes into view');
	await key(page, 'test-close').click();
	await key(page, 'panel').click();
	await page.setViewportSize({ width: 1280, height: 900 });
	await row(page, waiting).getByRole('button', { name: 'Don’t print' }).click();
	await row(page, waiting).getByText('Skipped').waitFor();
	t.ok(true, 'Skip ends it');
	await page.evaluate(() => window.__printer.restore());
	await page.locator('.opstation-status.is-good').waitFor({ timeout: 20_000 * slow });
	t.eq(/\bprinted\b/i.test((await page.locator('#opstation-root').innerText()).replace(/not printed/gi, '')), false, 'never claims an order was printed');

	const parked = await call('Queue', 'enqueue', waiting, 'manual', now() - 2400);
	await row(page, waiting).getByText('Waiting').waitFor({ timeout: 20_000 * slow });
	await c1.setOffline(true);
	await page.getByText('No connection to your site').first().waitFor({ timeout: 30_000 * slow });
	await call('Queue', 'dismiss', parked.id, 'skipped', now());
	await c1.setOffline(false);
	await page.locator('.opstation-status.is-good').waitFor({ timeout: 60_000 * slow });
	const heard = await page.locator('.opstation [aria-live]').textContent();
	t.ok(heard.includes('Connected to') && heard.includes(`#${waiting}`), 'the status and an order that change together are both announced');

	t.section('station: size, keyboard and focus');
	await key(page, 'panel').click();
	for (const width of [1280, 768, 320]) {
		await page.setViewportSize({ width, height: 900 });
		t.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${width} px: no sideways scrolling`);
		await page.screenshot({ path: path.join(shots, `panel-${width}.png`), fullPage: true });
	}
	const reached = new Set();
	await page.locator('h1').first().evaluate((el) => { el.tabIndex = -1; el.focus(); });
	for (let i = 0; i < 60; i++) {
		await page.keyboard.press('Tab');
		const k = await page.evaluate(() => document.activeElement?.dataset?.key);
		if (k) reached.add(k);
	}
	const buttons = await page.locator('#opstation-root button:enabled').evaluateAll((all) => all.map((b) => b.dataset.key));
	t.eq(buttons.filter((k) => !reached.has(k)), [], 'the keyboard reaches every button');
	await key(page, 'panel').click();
	await page.setViewportSize({ width: 1280, height: 900 });

	t.section('station: two devices');
	const c2 = await context();
	const other = await open(c2);
	await key(other, 'start').click();
	await key(other, 'takeover').waitFor();
	t.ok((await other.locator('.opstation-alerts').innerText()).includes('admin (Windows)') || process.platform !== 'win32', 'asks before taking over, and says from whom');
	await page.evaluate(() => { window.__start = window.__printer.jobs.length; });
	const five = [];
	for (let i = 0; i < 5; i++) five.push(await order());
	await key(other, 'takeover').click();
	await page.getByText('Another device took over').first().waitFor({ timeout: 20_000 * slow });
	await until(other, (n) => window.__printer.jobs.length >= n, 5 - await page.evaluate(() => window.__printer.jobs.length - window.__start));
	await page.waitForTimeout(3000);
	const all = [...(await printed(page)).slice(await page.evaluate(() => window.__start)), ...await printed(other)];
	t.eq(five.map((n) => all.filter((text) => text.includes(`#${n}`)).length), [1, 1, 1, 1, 1], 'five orders, one ticket each');

	t.section('station: two tabs');
	const tab = await open(c2);
	await start(tab);
	await other.getByText('Another device took over').first().waitFor({ timeout: 20_000 * slow });
	const had = (await printed(other)).length;
	await order();
	t.ok(await count(tab, 1, 15_000), 'the last tab prints');
	t.eq((await printed(other)).length, had, 'the first one does not');
	await other.close();
	await page.close();

	t.section('station: a day with the page open');
	await tab.evaluate(() => { window.wp.apiFetch.nonceMiddleware.nonce = 'stale00000'; });
	await order();
	t.ok(await count(tab, 2, 15_000), 'an old nonce renews itself');
	const cookies = await c2.cookies();
	await c2.clearCookies();
	await tab.getByText('You were logged out').first().waitFor({ timeout: 15_000 * slow });
	t.ok(true, 'an expired login is shown within 15 s');
	await c2.addCookies(cookies);
	await tab.locator('.opstation-status.is-good').waitFor({ timeout: 15_000 * slow });
	t.ok(true, 'and it goes on after logging in again');
	await c2.setOffline(true);
	await tab.getByText('No connection to your site').first().waitFor({ timeout: 15_000 * slow });
	await c2.setOffline(false);
	await tab.locator('.opstation-status.is-good').waitFor({ timeout: 15_000 * slow });
	t.ok(true, 'a lost network is shown and heals');
	await tab.close();

	t.section('station: old orders');
	await control('reset');
	await live();
	await call('Queue', 'enqueue', await order({ status: 'pending' }), 'manual', now() - 2400);
	const later = await open(c2);
	await start(later);
	await later.getByText('has waited more than 30 minutes').waitFor();
	t.eq((await printed(later)).length, 0, 'asks first');
	await key(later, 'print-old').click();
	t.ok(await count(later, 1), 'Print all prints them');
	// The answer covers what is old until the queue is clear, so let it clear.
	await later.locator('.opstation-job.is-sent').waitFor();
	await key(later, 'print-old').waitFor({ state: 'detached' });
	await call('Queue', 'enqueue', await order({ status: 'pending' }), 'manual', now() - 2400);
	await key(later, 'skip-old').click({ timeout: 20_000 * slow });
	await later.locator('.opstation-job.is-dismissed').waitFor();
	t.eq((await printed(later)).length, 1, 'Skip does not');

	t.section('station: system window');
	await key(later, 'panel').click();
	await later.evaluate(() => { window.__calls = 0; window.print = () => { window.__calls++; }; });
	await key(later, 'method-system').check();
	const tapped = await order();
	await row(later, tapped).locator('[data-key^="tap-"]').waitFor({ timeout: 20_000 * slow });
	t.eq(await later.evaluate(() => window.__calls), 0, 'waits for a tap');
	await row(later, tapped).locator('[data-key^="tap-"]').click();
	await row(later, tapped).getByText('Sent to printer').waitFor();
	t.eq(await later.evaluate(() => window.__calls), 1, 'one print window per tap');
	await later.emulateMedia({ media: 'print' });
	t.eq(await later.evaluate(() => [...document.body.children].filter((el) => getComputedStyle(el).display !== 'none' && !['SCRIPT', 'STYLE'].includes(el.tagName)).map((el) => el.id)), ['opstation-print'], 'only the ticket goes to paper');
	t.ok((await later.locator('#opstation-print').innerText()).includes(`#${tapped}`), 'and it is the right one');

	t.section('station: background timer blocked');
	await later.close();
	await control('reset');
	await live();
	await c2.route('**/ticker-worker.js*', (route) => route.abort());
	const blocked = await open(c2);
	await key(blocked, 'panel').click();
	await key(blocked, 'method-bluetooth').check();
	await start(blocked);
	await blocked.waitForTimeout(3000);
	await order();
	t.ok(await count(blocked, 1, 25_000), 'orders still print');

	t.section('station: a setting that was not saved');
	const box = key(blocked, 'auto');
	t.ok(await box.isChecked(), 'on');
	await c2.route('**/order-print-station/v1/settings*', (route) => route.abort());
	await box.click();
	t.ok(await until(blocked, () => document.querySelector('[data-key="auto"]').checked), 'goes back to what the shop has');
	await c2.unroute('**/order-print-station/v1/settings*');

	t.section('station: screen lock');
	const lamp = await c2.newPage();
	await lamp.addInitScript(() => {
		window.__locks = [];
		Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => {
			const lock = { released: false };
			window.__locks.push(lock);
			return lock;
		} } });
	});
	await lamp.goto(url);
	await key(lamp, 'start').click();
	await key(lamp, 'takeover').or(lamp.locator('.opstation-status.is-good, .opstation-status.is-bad')).first().waitFor();
	t.eq(await lamp.evaluate(() => window.__locks.length), 1, 'asked for once');
	await c2.setOffline(true);
	await lamp.getByText('No connection to your site').first().waitFor({ timeout: 25_000 * slow });
	// Going to another app and back: the browser drops the lock and says so.
	await lamp.evaluate(() => { window.__locks[0].released = true; document.dispatchEvent(new Event('visibilitychange')); });
	await c2.setOffline(false);
	t.ok(await until(lamp, () => window.__locks.length > 1), 'asked for again when the connection is back');

	t.eq([...outside], [], 'nothing leaves the site');
	await c1.close();
	await c2.close();
}
