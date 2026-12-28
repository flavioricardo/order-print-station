import { randomUUID } from 'node:crypto';

const slug = 'order-print-station/order-print-station.php';

export default async function ({ t, base, control, call, browser, login }) {
	const now = () => Math.floor(Date.now() / 1000);
	const jobs = async (id) => (await call('Queue', 'visible', now())).filter((j) => j.order_id === id);
	const start = (at = now()) => call('Station', 'start', randomUUID(), randomUUID(), 'Kitchen', true, at);
	const context = await (await browser()).newContext();
	const page = await login(context);
	const notice = async () => (await page.locator('.notice').allInnerTexts()).join('\n');

	for (const hpos of [true, false]) {
		const name = hpos ? 'HPOS' : 'posts storage';
		t.section(`admin: Print buttons, ${name}`);
		await control('reset');
		await control('hpos', { on: hpos });
		const { id } = await control('order', { status: 'processing' });
		const list = hpos ? '/wp-admin/admin.php?page=wc-orders' : '/wp-admin/edit.php?post_type=shop_order';
		const edit = hpos ? `/wp-admin/admin.php?page=wc-orders&action=edit&id=${id}` : `/wp-admin/post.php?post=${id}&action=edit`;

		await page.goto(base + list);
		const button = page.locator(`a.opstation-print[href*="order_id=${id}&"]`);
		t.eq(await button.count(), 1, 'the list has a Print button');
		await Promise.all([page.waitForNavigation(), button.click()]);
		t.ok(page.url().startsWith(base + list), 'returns to the list');
		t.ok((await notice()).includes(`Order #${id} is in the print queue. It will print when a Print Station is open.`), 'says a station must be opened');
		t.eq((await jobs(id)).map((j) => j.source), ['manual'], 'one manual job');

		await control('reset');
		await start();
		await page.goto(base + edit);
		await Promise.all([page.waitForNavigation(), page.click('a.opstation-print')]);
		t.ok(page.url().startsWith(base + edit), 'returns to the order');
		t.ok((await notice()).includes(`Order #${id} was sent to the Print Station.`), 'says it was sent');
		t.eq((await jobs(id)).length, 1, 'one job from the order screen');

		await control('reset');
		const forged = await page.goto(`${base}/wp-admin/admin-post.php?action=opstation_print&order_id=${id}&_wpnonce=nope`);
		t.eq([forged.status(), (await jobs(id)).length], [403, 0], 'a forged link does nothing');
	}
	await control('hpos', { on: process.env.E2E_HPOS !== 'no' });

	t.section('admin: the page');
	await control('reset');
	await page.goto(`${base}/wp-admin/index.php`);
	t.eq(await page.locator('#toplevel_page_woocommerce a[href="admin.php?page=order-print-station"]').innerText(), 'Print Station', 'is in the WooCommerce menu');
	await page.goto(`${base}/wp-admin/admin.php?page=order-print-station`);
	t.eq(await page.locator('#opstation-root').count(), 1, 'opens');
	await control('user', { login: 'buyer', role: 'customer' });
	const buyer = await (await browser()).newContext();
	const shop = await buyer.newPage();
	await shop.goto(`${base}/wp-login.php`);
	await shop.fill('#user_login', 'buyer');
	await shop.fill('#user_pass', 'password');
	await Promise.all([shop.waitForNavigation(), shop.click('#wp-submit')]);
	const denied = await shop.goto(`${base}/wp-admin/admin-post.php?action=opstation_print&order_id=1`);
	t.eq(denied.status(), 403, 'customers cannot print');
	await buyer.close();

	t.section('admin: closed station');
	const T = now();
	const late = (at) => call('Watchdog', 'is_late', at);
	t.eq(await late(T), false, 'an empty queue is not late');
	await call('Queue', 'enqueue', 501, 'manual', T);
	await call('Queue', 'enqueue', 502, 'auto', T);
	t.eq([await late(T + 299), await late(T + 301)], [false, true], 'late after 5 minutes');
	await start(T + 290);
	t.eq(await late(T + 301), false, 'not while a station is open');
	t.eq(await late(T + 290 + 91), true, 'late again once it goes silent');

	const failing = await call('Queue', 'enqueue', 503, 'manual', T);
	for (let i = 0; i < 3; i++) {
		const job = await call('Queue', 'claim', 's1', T, { job_id: failing.id });
		await call('Queue', 'finish', job.id, job.token, false, 'timeout', T);
	}
	t.eq(await call('Queue', 'count_waiting'), 3, 'an order that failed still needs someone');
	await call('Queue', 'dismiss', failing.id, 'skipped', T);

	const dashboard = `${base}/wp-admin/index.php`;
	await page.goto(dashboard);
	t.ok(!(await notice()).includes('waiting to be printed'), 'no alert before time');
	await control('clock', { offset: 500 });
	await page.goto(dashboard);
	t.ok((await notice()).includes('2 orders are waiting to be printed'), 'alert in wp-admin');
	t.eq(await page.locator('.notice a[href*="page=order-print-station"]').count(), 1, 'with a link to the station');
	await page.goto(`${base}/wp-admin/admin.php?page=wc-orders`);
	t.ok((await notice()).includes('waiting to be printed'), 'also among the orders');
	for (const other of ['plugins.php', 'edit.php', 'options-general.php']) {
		await page.goto(`${base}/wp-admin/${other}`);
		t.ok(!(await notice()).includes('waiting to be printed'), `not on ${other}`);
	}
	await page.goto(`${base}/wp-admin/admin.php?page=order-print-station`);
	t.ok(!(await notice()).includes('waiting to be printed'), 'not on the station itself');
	await control('clock', { offset: 0 });

	t.section('admin: e-mail');
	const mails = async () => (await control('mails')).length;
	await control('option', { woocommerce_new_order_settings: { enabled: 'yes', recipient: 'kitchen@example.com' } });
	const at = T + 500;
	await call('Watchdog', 'check', T + 100);
	t.eq(await mails(), 0, 'nothing before time');
	await call('Watchdog', 'check', at);
	const [mail] = await control('mails');
	t.eq(mail?.to, 'kitchen@example.com', 'goes to whoever receives new orders');
	t.ok(mail?.message.includes('2 orders') && mail.message.includes('page=order-print-station'), 'says how many and where');
	await call('Watchdog', 'check', at + 1800);
	t.eq(await mails(), 1, 'not again within an hour');
	await call('Watchdog', 'check', at + 3660);
	t.eq(await mails(), 2, 'again after an hour');
	await call('Settings', 'update', { email_alert: false }, T);
	await call('Watchdog', 'check', at + 7400);
	t.eq(await mails(), 2, 'never when turned off');
	await control('option', { woocommerce_new_order_settings: null });

	t.section('admin: schedule, deactivation and uninstall');
	await page.goto(dashboard);
	t.eq((await control('leftovers')).scheduled, ['opstation_check', 'opstation_cleanup'], 'both tasks are scheduled');
	// wp-admin calls admin-ajax.php in the background, also while the plugin is being turned off.
	await call('Watchdog', 'unschedule');
	await fetch(`${base}/wp-admin/admin-ajax.php?action=opstation-none`);
	t.eq((await control('leftovers')).scheduled, [], 'a background request does not bring the tasks back');
	await page.goto(dashboard);
	t.eq((await control('leftovers')).scheduled, ['opstation_check', 'opstation_cleanup'], 'opening wp-admin does');
	await control('plugin', { slug, active: false });
	const off = await control('leftovers');
	t.eq([off.scheduled, off.table], [[], true], 'deactivating stops the tasks and keeps the queue');
	await control('uninstall', { slug });
	const gone = await control('leftovers');
	t.eq([gone.table, gone.options], [false, []], 'uninstalling removes table and options');
	await control('plugin', { slug, active: true });
	t.eq((await control('leftovers')).table, true, 'activating creates the table again');
	await context.close();
}
