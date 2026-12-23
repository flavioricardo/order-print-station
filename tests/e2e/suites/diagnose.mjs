import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../harness.mjs';

export default async function ({ t, base, control, call, browser, login, slow }) {
	const context = await (await browser()).newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
	context.setDefaultTimeout(30_000 * slow);
	await context.addInitScript(readFileSync(path.join(root, 'tests/e2e/fake-printer.js'), 'utf8'));
	const page = await login(context);
	await call('Settings', 'update', { auto: true }, Math.floor(Date.now() / 1000) - 5);
	await page.goto(`${base}/wp-admin/admin.php?page=order-print-station`);
	const key = (k) => page.locator(`[data-key="${k}"]`);
	const printed = () => page.evaluate(() => window.__printer.jobs);
	const count = (n) => page.waitForFunction((n) => window.__printer.jobs.length >= n, n, { timeout: 25_000 * slow, polling: 100 }).then(() => true, () => false);
	const ruler = (text) => text.split(/[\r\n]+/).map((l) => l.replace(/\x1b[Eat].|\x1d!./gs, '')).find((l) => /^1234567890/.test(l));

	t.section('diagnose: test print');
	await key('test').click();
	await key('answer-wrapped').waitFor();
	const [first] = await printed();
	t.eq([ruler(first)?.length, first.includes('TEST')], [32, true], 'ruler of 32 letters, marked TEST');
	t.eq((await call('Queue', 'visible', Math.floor(Date.now() / 1000))).length, 0, 'a test is not in the queue');
	await key('answer-wrapped').click();
	await key('apply').click();
	await key('answer-ok').waitFor();
	t.eq(ruler((await printed())[1])?.length, 30, 'broken lines: 30 letters, and tests again');
	await page.reload();
	await key('panel').click();
	t.eq(await key('columns').inputValue(), '30', 'the setting stays');

	t.section('diagnose: image mode');
	await key('test').click();
	await key('answer-wrong_letters').click();
	await key('apply').click();
	await key('answer-ok').waitFor();
	t.ok((await page.evaluate(() => window.__printer.received)).includes('\x1dv0'), 'wrong letters: prints a picture');
	await key('answer-nothing').click();
	await key('copy').click();
	await key('copy').getByText('Copied').waitFor();
	const report = await page.evaluate(() => navigator.clipboard.readText());
	t.ok(/WordPress: 7/.test(report) && report.includes('Mode: image') && report.includes('MPT-II'), 'the diagnosis is on the clipboard');
	t.ok(!report.includes('127.0.0.1') && !report.includes('admin'), 'without address or user');
	await key('test-close').click();

	t.section('diagnose: tests and orders');
	await key('mode').selectOption('text');
	await key('start').click();
	await page.locator('.opstation-status.is-good').waitFor();
	const before = (await printed()).length;
	const { id } = await control('order', { status: 'processing' });
	await key('test').click();
	t.ok(await count(before + 2), 'both come out');
	const last = (await printed()).slice(before);
	t.eq([last.filter((j) => j.includes('TEST')).length, last.filter((j) => j.includes(`#${id}`)).length], [1, 1], 'each on its own paper');
	await page.evaluate(() => { window.__printer.failAfter = 1; });
	await key('answer-ok').click();
	await key('test').click();
	await page.locator('.opstation-test').getByText('The connection dropped while printing').waitFor();
	t.ok(true, 'a failed test says why');

	t.section('diagnose: not listed');
	await page.reload();
	await key('panel').click();
	await key('not-listed').click();
	t.ok((await page.locator('.opstation-test').innerText()).includes('Low Energy'), 'explains BLE and classic Bluetooth');
	await key('choose-all').click();
	await key('disconnect').waitFor();
	t.ok(true, 'and can show every device');
	await context.close();
}
