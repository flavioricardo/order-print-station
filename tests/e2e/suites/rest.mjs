import { randomUUID } from 'node:crypto';

export default async function ({ t, base, control, call, api, client }) {
	const now = () => Math.floor(Date.now() / 1000);
	const s1 = { station_id: randomUUID(), device_id: randomUUID(), name: 'Kitchen tablet' };
	const s2 = { station_id: randomUUID(), device_id: randomUUID(), name: 'Counter PC' };
	const start = (s, extra = {}) => api('/station/start', { ...s, ...extra });
	const poll = async (s, extra = {}) => (await api('/station/poll', { station_id: s.station_id, ...extra })).body;
	const claim = async (s, extra = {}) => (await api('/jobs/claim', { station_id: s.station_id, ...extra })).body;
	const finish = (job, token, ok, error_code = '') => api(`/jobs/${job.id}/finish`, { token, ok, error_code });
	const order = async (body = { status: 'processing' }) => (await control('order', body)).id;
	const print = async (id) => (await api(`/orders/${id}/print`)).body;

	t.section('rest: who may enter');
	await control('user', { login: 'buyer', role: 'customer' });
	await control('user', { login: 'manager', role: 'shop_manager' });
	const buyer = await client('buyer', 'password');
	const routes = ['/station/start', '/station/poll', '/jobs/claim', '/jobs/1/finish', '/jobs/1/wait-tap', '/jobs/1/retry', '/jobs/1/dismiss', '/jobs/dismiss-old', '/orders/1/print', '/settings'];
	const body = { ...s1, token: 'x', ok: true };
	for (const route of routes) {
		const anonymous = await fetch(`${base}/wp-json/order-print-station/v1${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
		t.eq([anonymous.status, (await buyer(route, body)).status], [401, 403], `${route}: closed to visitors and customers`);
	}
	t.eq((await (await client('manager', 'password'))('/settings')).status, 200, 'shop managers may enter');

	t.section('rest: one active station');
	const first = await start(s1);
	t.eq([first.status, first.body.active], [200, true], 'starts');
	t.ok(/no-store/.test(first.headers.get('cache-control')), 'never cached');
	const busy = await start(s2);
	t.eq([busy.status, busy.body.code, busy.body.data.name], [409, 'opstation_busy', 'Kitchen tablet'], 'the second device is told who is printing');
	t.eq((await api('/jobs/claim', { station_id: s2.station_id })).body.code, 'opstation_not_active', 'and cannot claim');
	t.eq((await poll(s2)).active, false, 'but sees the queue');
	t.eq((await start(s2, { takeover: true })).status, 200, 'takes over when confirmed');
	t.eq((await poll(s1)).active, false, 'the first one learns it was replaced');
	const tab = { ...s2, station_id: randomUUID() };
	t.eq((await start(tab)).status, 200, 'a new tab on the same device needs no confirmation');
	t.eq((await poll(s2)).active, false, 'and the old tab stops');
	await control('clock', { offset: 80 });
	t.eq((await start(s1)).status, 409, 'silent for 80 s is still active');
	await control('clock', { offset: 91 });
	t.eq((await start(s1)).status, 200, 'silent for 91 s is not');
	await control('clock', { offset: 0 });
	t.eq((await start({ ...s1, station_id: 'nope' })).status, 400, 'ids are UUIDs');

	const at = 1_800_000_000;
	await call('Station', 'start', s1.station_id, s1.device_id, s1.name, true, at);
	t.eq([(await call('Station', 'active', at + 90))?.id, await call('Station', 'active', at + 91)], [s1.station_id, null], 'the exact limit is 90 s');

	t.section('rest: printing an order');
	await start(s1, { takeover: true });
	const id = await order();
	const queued = await print(id);
	t.eq([queued.job.source, queued.station_active], ['manual', true], 'print by hand');
	t.eq((await api('/orders/999999/print')).status, 404, 'unknown order');
	const view = (await poll(s1)).jobs[0];
	t.eq([view.order_number, view.service_label, typeof view.order_time, view.edit_url.includes(`${id}`)], [String(id), '', 'string', true], 'what the list shows');
	t.ok(!JSON.stringify(view).includes('Ana'), 'the list carries no customer name');
	let got = await claim(s1);
	t.eq([got.job.id, got.ticket.number, got.ticket.marks], [queued.job.id, String(id), []], 'claim brings the ticket');
	t.eq((await claim(s1)).job, null, 'nothing else to claim');
	t.eq((await finish(got.job, 'wrong', true)).body.code, 'opstation_stale', 'a wrong token is refused');
	t.eq((await finish(got.job, got.token, false, 'write_failed')).body.state, 'retrying', 'a failure returns to the queue');
	got = await claim(s1);
	t.eq(got.ticket.marks, ['POSSIBLE DUPLICATE'], 'the second attempt is marked');
	t.eq((await finish(got.job, got.token, true)).body.state, 'sent', 'sent');
	t.eq((await print(id)).job.source, 'reprint', 'printing again');
	got = await claim(s1);
	t.eq(got.ticket.marks, ['REPRINT'], 'is marked as a reprint');
	await finish(got.job, got.token, false, 'x');
	got = await claim(s1);
	t.eq(got.ticket.marks, ['REPRINT', 'POSSIBLE DUPLICATE'], 'both marks');
	await finish(got.job, got.token, true);

	t.section('rest: orders that changed while waiting');
	await api('/settings', { auto: true });
	const gone = {};
	for (const kind of ['cancelled', 'refunded', 'trash', 'deleted']) gone[kind] = await order();
	const good = await order();
	await control('status', { id: gone.cancelled, status: 'cancelled' });
	await control('status', { id: gone.refunded, status: 'refunded' });
	await control('delete-order', { id: gone.trash });
	await control('delete-order', { id: gone.deleted, force: true });
	got = await claim(s1);
	t.eq(got.job.order_id, good, 'goes straight to the good one');
	await finish(got.job, got.token, true);
	const after = Object.fromEntries((await poll(s1)).jobs.map((j) => [j.order_id, [j.state, j.error_code]]));
	t.eq([after[gone.cancelled], after[gone.refunded], after[gone.trash], after[gone.deleted]], [['dismissed', 'order_cancelled'], ['dismissed', 'order_cancelled'], ['dismissed', 'order_missing'], ['dismissed', 'order_missing']], 'and says why the others did not print');
	await print(gone.cancelled);
	got = await claim(s1);
	t.eq([got.job.order_id, got.ticket.marks], [gone.cancelled, ['ORDER CANCELLED']], 'a cancelled order prints when asked, and says so');
	await finish(got.job, got.token, true);

	t.section('rest: keeping claims alive and catching up');
	await print(good);
	got = await claim(s1);
	await control('clock', { offset: 50 });
	await poll(s1, { sending: { id: got.job.id, token: got.token } });
	await control('clock', { offset: 100 });
	t.eq((await poll(s1)).jobs[0].state, 'sending', 'polling renews what is being sent');
	await control('clock', { offset: 111 });
	t.eq((await poll(s1)).jobs[0].state, 'retrying', 'polling takes back what expired');
	await control('clock', { offset: 0 });
	await control('reset');
	await start(s1);
	await poll(s1);
	// Dated ahead of the switch, so orders left by the sections above stay out.
	const missed = await order({ status: 'processing', age: -30 });
	await call('Settings', 'update', { auto: true }, now() + 10);
	t.eq((await poll(s1)).jobs.length, 0, 'the sweep does not run on every poll');
	await control('clock', { offset: 61 });
	t.eq((await poll(s1)).jobs.map((j) => j.order_id), [missed], 'it runs once a minute');
	await control('clock', { offset: 0 });

	t.section('rest: tickets that cannot be built');
	await control('option', { e2e_ticket_throws: 1 });
	const broken = await api('/jobs/claim', { station_id: s1.station_id });
	t.eq([broken.status, broken.body.job], [200, null], 'no error page');
	const failed = (await poll(s1)).jobs[0];
	t.eq([failed.state, failed.error_code], ['failed', 'ticket_error'], 'the job is shown as failed');
	await control('option', { e2e_ticket_throws: null });
	t.eq((await api(`/jobs/${failed.id}/retry`)).body.ok, true, 'and can be tried again');

	t.section('rest: taps, skipping and settings');
	t.eq((await api(`/jobs/${failed.id}/wait-tap`)).body.ok, true, 'waits for a tap');
	t.eq((await claim(s1)).job, null, 'does not go by itself');
	got = await claim(s1, { job_id: failed.id, include_tap: true });
	t.eq(got.job.id, failed.id, 'goes with the tap');
	await finish(got.job, got.token, true);
	await call('Queue', 'enqueue', missed, 'manual', now() - 2000);
	t.eq((await poll(s1)).old_count, 1, 'old jobs are counted');
	t.eq((await claim(s1)).job, null, 'and wait');
	t.eq((await api('/jobs/dismiss-old')).body.count, 1, 'and can be skipped');
	t.eq((await api(`/jobs/${failed.id}/dismiss`)).body.ok, false, 'a sent job cannot be skipped');
	const settings = (await api('/settings', { statuses: ['on-hold'], email_alert: false })).body;
	t.eq([settings.statuses, settings.email_alert, settings.auto], [['on-hold'], false, true], 'settings');

	t.section('rest: taking over while the old station polls');
	t.eq((await control('touch-race')).owner, 'new-tab', 'the new device keeps the queue');
	await call('Station', 'start', s1.station_id, s1.device_id, s1.name, true, now());

	t.section('rest: a site copied without the queue table');
	await call('Settings', 'update', { auto: false }, now());
	await call('Settings', 'update', { auto: true, statuses: ['processing'] }, now() - 60);
	await control('drop-table');
	const { id: orphan } = await control('order', { status: 'processing' });
	await control('option', { opstation_last_catch_up: 0 });
	const healed = (await poll(s1)).jobs;
	t.ok(healed.some((j) => j.order_id === orphan), 'the page brings the table back, with the order that missed it');
	await control('clear-log');
	await call('Settings', 'update', { auto: false }, now());
	for (const j of healed) await call('Queue', 'dismiss', j.id, 'skipped', now());

	t.section("rest: the shop's language");
	await control('admin-locale', { locale: 'pt_BR' });
	await control('option', { e2e_ticket_locale: 1 });
	await print(missed);
	got = (await api(`/jobs/claim?_locale=user`, { station_id: s1.station_id })).body;
	t.eq(got.ticket.shop, 'en_US', "tickets use the shop's language, not the user's");
	await control('admin-locale', { locale: '' });
}
