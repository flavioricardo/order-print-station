import test from 'node:test';
import assert from 'node:assert/strict';
import { createController } from '../../order-print-station/src/controller.js';
import { ticket } from './fixtures.mjs';

const http = (status, code = 'x', data = {}) => Object.assign(new Error(code), { status, code, data });
const network = () => Object.assign(new Error('fetch_error'), { status: 0, code: 'fetch_error' });

/** The server's queue in a few lines: enough to answer the controller. */
function fakeApi(jobs = []) {
	const api = {
		calls: [], jobs, active: true, old: [], fail: {}, tickets: {},
		log: (name, args) => {
			api.calls.push([name, args]);
			const failure = api.fail[name];
			if (failure?.times > 0) {
				failure.times--;
				throw failure.error();
			}
		},
		names: () => api.calls.map(([name]) => name),
		count: (name) => api.names().filter((n) => n === name).length,
	};
	const find = (id) => api.jobs.find((j) => j.id === id);
	return Object.assign(api, {
		start: async (args) => api.log('start', args),
		poll: async (args) => {
			api.log('poll', args);
			return { active: api.active, jobs: api.jobs.map((j) => ({ ...j })), old_count: api.old.length, settings: { auto: true } };
		},
		claim: async (args) => {
			api.log('claim', args);
			const states = args.include_tap ? ['waiting', 'retrying', 'needs_tap'] : ['waiting', 'retrying'];
			const job = api.jobs.find((j) => states.includes(j.state) && (!args.job_id || j.id === args.job_id) && (args.include_old || args.job_id || !api.old.includes(j.id)));
			if (!job) return { job: null, token: '', ticket: null };
			Object.assign(job, { state: 'sending', attempts: (job.attempts ?? 0) + 1 });
			return { job: { ...job }, token: `t${job.id}-${job.attempts}`, ticket: api.tickets[job.id] ?? ticket({ number: String(job.id) }) };
		},
		finish: async (id, args) => {
			api.log('finish', { id, ...args });
			const job = find(id);
			job.state = args.ok ? 'sent' : job.attempts >= 3 ? 'failed' : 'retrying';
			api.old = api.old.filter((o) => o !== id);
			return { state: job.state };
		},
		waitTap: async (id) => { api.log('waitTap', id); find(id).state = 'needs_tap'; },
		retry: async (id) => { api.log('retry', id); Object.assign(find(id), { state: 'waiting', attempts: 0 }); },
		dismiss: async (id) => { api.log('dismiss', id); find(id).state = 'dismissed'; },
		dismissOld: async () => { api.log('dismissOld'); for (const id of api.old) find(id).state = 'dismissed'; api.old = []; },
		print: async (orderId) => { api.log('print', orderId); api.jobs.push({ id: 100 + api.jobs.length, order_id: orderId, state: 'waiting' }); },
		settings: async (changes) => { api.log('settings', changes); return changes; },
	});
}

function fakeTransport(over = {}) {
	const listeners = new Set();
	const t = {
		method: 'bluetooth', device: { mode: 'text' }, needsTap: false, connected: true, printed: [], reconnects: 0, canReconnect: true, onPrint: async () => {},
		onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
		set: (connected) => { t.connected = connected; listeners.forEach((fn) => fn(connected)); },
		reconnect: async () => { t.reconnects++; if (t.canReconnect && !t.connected) t.set(true); return t.connected; },
		disconnect: async () => { t.connected = false; },
		print: async (data) => { t.printed.push(data.number); await t.onPrint(data); },
		...over,
	};
	return t;
}

const job = (id, state = 'waiting') => ({ id, order_id: id, state });
const make = (api, transport) => createController({ api, transport, stationId: 's', deviceId: 'd', name: 'Kitchen' });
const flush = () => new Promise((r) => setImmediate(r));

test('prints what waits, one at a time, and reports it', async () => {
	const api = fakeApi([job(1), job(2)]);
	let busy = 0;
	const t = fakeTransport({ onPrint: async () => { assert.equal(++busy, 1); await flush(); busy--; } });
	const c = make(api, t);
	assert.equal(c.state.phase, 'idle');
	await c.start();
	assert.deepEqual([c.state.phase, t.printed], ['running', ['1', '2']]);
	assert.deepEqual(c.state.jobs.map((j) => j.state), ['sent', 'sent']);
	assert.equal(c.state.alarm, false);
	await c.tick();
	assert.equal(t.printed.length, 2);
});

test('before Start it shows the queue and prints nothing', async () => {
	const api = fakeApi([job(1)]);
	api.active = false;
	const c = make(api, fakeTransport());
	await c.tick();
	assert.deepEqual([c.state.phase, c.state.jobs.length, api.count('claim'), c.state.alarm], ['idle', 1, 0, false]);
});

test('claims nothing without a printer', async () => {
	const api = fakeApi([job(1)]);
	const t = fakeTransport({ connected: false, canReconnect: false });
	const c = make(api, t);
	await c.start();
	assert.deepEqual([api.count('claim'), c.state.needsConnection, c.state.alarm], [0, true, true]);
	t.set(true);
	await c.idle();
	assert.deepEqual([t.printed, c.state.needsConnection, c.state.alarm], [['1'], false, false]);
});

test('a failed write is reported, then it reconnects before claiming again', async () => {
	const api = fakeApi([job(1)]);
	const t = fakeTransport();
	t.onPrint = async () => {
		if (t.printed.length === 1) {
			t.connected = false;
			throw Object.assign(new Error('gone'), { code: 'write_failed' });
		}
	};
	const c = make(api, t);
	await c.start();
	assert.deepEqual(api.calls.find(([n]) => n === 'finish')[1], { id: 1, token: 't1-1', ok: false, error_code: 'write_failed' });
	assert.equal(c.state.lastError, 'write_failed');
	await c.tick();
	assert.deepEqual([t.reconnects, t.printed, c.state.jobs[0].state], [1, ['1', '1'], 'sent']);
});

test('a result that does not get through is repeated, and the ticket is not', async () => {
	const api = fakeApi([job(1), job(2)]);
	api.fail.finish = { times: 3, error: network };
	const t = fakeTransport();
	const c = make(api, t);
	await c.start();
	assert.deepEqual([c.state.phase, c.state.alarm], ['offline', true]);
	await c.tick();
	await c.tick();
	assert.deepEqual([t.printed, api.count('claim')], [['1'], 1], 'nothing else is claimed meanwhile');
	await c.tick();
	assert.deepEqual([t.printed, c.state.phase], [['1', '2'], 'running']);
	const results = api.calls.filter(([n, a]) => n === 'finish' && a.id === 1).map(([, a]) => a);
	assert.equal(results.length, 4);
	assert.ok(results.every((r) => r.ok === true && r.token === 't1-1'));
});

test('a result the server no longer wants is dropped', async () => {
	const api = fakeApi([job(1), job(2)]);
	api.fail.finish = { times: 1, error: () => http(409, 'opstation_stale') };
	const t = fakeTransport();
	await make(api, t).start();
	assert.deepEqual(t.printed, ['1', '2']);
});

test('methods that need a touch wait for it', async () => {
	const api = fakeApi([job(1), job(2)]);
	const t = fakeTransport({ needsTap: true });
	const c = make(api, t);
	await c.start();
	assert.deepEqual([t.printed, c.state.jobs.map((j) => j.state), c.state.alarm], [[], ['needs_tap', 'needs_tap'], true]);
	await c.tap(2);
	assert.deepEqual([t.printed, c.state.jobs.map((j) => j.state)], [['2'], ['needs_tap', 'sent']]);
	await c.tap(1);
	assert.equal(c.state.alarm, false);
});

test('old orders wait for an answer, new ones do not', async () => {
	const setup = async () => {
		const api = fakeApi([job(1), job(2)]);
		api.old = [1];
		const t = fakeTransport();
		const c = make(api, t);
		await c.start();
		assert.deepEqual([t.printed, c.state.oldCount], [['2'], 1]);
		return { api, t, c };
	};
	const yes = await setup();
	await yes.c.decideOld('print');
	assert.deepEqual([yes.t.printed, yes.c.state.oldCount], [['2', '1'], 0]);
	yes.api.jobs.push(job(3));
	yes.api.old = [3];
	await yes.c.tick();
	assert.equal(yes.c.state.oldCount, 1, 'asks again another day');
	assert.equal(yes.t.printed.length, 2);
	const no = await setup();
	await no.c.decideOld('skip');
	assert.deepEqual([no.t.printed, no.c.state.jobs[0].state], [['2'], 'dismissed']);
});

test('old orders with a tap method wait for the answer too', async () => {
	const api = fakeApi([{ ...job(1), old: true }]);
	api.old = [1];
	const c = make(api, fakeTransport({ needsTap: true }));
	await c.start();
	assert.equal(c.state.jobs[0].state, 'waiting');
	await c.decideOld('print');
	assert.equal(c.state.jobs[0].state, 'needs_tap');
});

test('suggests image mode when letters would be lost', async () => {
	const api = fakeApi([job(1)]);
	api.tickets[1] = ticket({ number: '1', shop: 'ร้านอาหาร' });
	const t = fakeTransport();
	const c = make(api, t);
	await c.start();
	assert.deepEqual([t.printed, c.state.suggestImage], [['1'], true]);
	const other = fakeTransport({ device: { mode: 'image' } });
	c.setTransport(other);
	assert.equal(c.state.suggestImage, false);
	api.jobs.push(job(2));
	api.tickets[2] = api.tickets[1];
	await c.tick();
	assert.equal(c.state.suggestImage, false);
});

test('replaced by another device, it stops', async () => {
	const api = fakeApi([]);
	const t = fakeTransport();
	const c = make(api, t);
	await c.start();
	api.active = false;
	api.jobs.push(job(1));
	await c.tick();
	assert.deepEqual([c.state.phase, t.printed, c.state.alarm], ['replaced', [], false]);
	api.active = true;
	await c.start({ takeover: true });
	assert.deepEqual([c.state.phase, t.printed], ['running', ['1']]);
});

test('replaced between the poll and the claim', async () => {
	const api = fakeApi([job(1)]);
	api.fail.claim = { times: 1, error: () => http(409, 'opstation_not_active') };
	const c = make(api, fakeTransport());
	await c.start();
	assert.equal(c.state.phase, 'replaced');
});

test('another device is printing: says which', async () => {
	const api = fakeApi([job(1)]);
	api.active = false;
	api.fail.start = { times: 1, error: () => http(409, 'opstation_busy', { name: 'Counter' }) };
	const c = make(api, fakeTransport());
	assert.deepEqual(await c.start(), { busy: 'Counter' });
	assert.equal(c.state.phase, 'idle');
});

test('an expired login and a lost network are told apart, and heal', async () => {
	const api = fakeApi([]);
	const c = make(api, fakeTransport());
	await c.start();
	for (const [error, phase] of [[() => http(401), 'logged_out'], [() => http(403), 'logged_out'], [network, 'offline'], [() => http(500), 'offline']]) {
		api.fail.poll = { times: 1, error };
		await c.tick();
		assert.deepEqual([c.state.phase, c.state.alarm], [phase, true]);
		await c.tick();
		assert.deepEqual([c.state.phase, c.state.alarm], ['running', false]);
	}
});

test('keeps polling while a long ticket goes out', async () => {
	const api = fakeApi([job(1)]);
	let done;
	const t = fakeTransport({ onPrint: () => new Promise((r) => { done = r; }) });
	const c = make(api, t);
	const running = c.start();
	while (!done) await flush();
	await c.tick();
	assert.deepEqual(api.calls.filter(([n]) => n === 'poll').at(-1)[1].sending, { id: 1, token: 't1-1' });
	assert.equal(api.count('claim'), 1);
	done();
	await running;
	assert.equal(c.state.jobs[0].state, 'sent');
});

test('a test print and orders take turns', async () => {
	const api = fakeApi([]);
	const t = fakeTransport();
	const c = make(api, t);
	await c.start();
	let done;
	const testing = c.runExclusive(() => new Promise((r) => { done = r; }));
	await flush();
	api.jobs.push(job(1));
	await c.tick();
	assert.deepEqual(t.printed, []);
	done('ok');
	assert.equal(await testing, 'ok');
	await c.idle();
	assert.deepEqual(t.printed, ['1']);
	await assert.rejects(c.runExclusive(async () => { throw new Error('no paper'); }), /no paper/);
	api.jobs.push(job(2));
	await c.tick();
	assert.deepEqual(t.printed, ['1', '2']);
});

test('three failures end in an alarm, and Try again, Skip and Reprint act at once', async () => {
	const api = fakeApi([job(1)]);
	const t = fakeTransport({ onPrint: async () => { throw Object.assign(new Error('x'), { code: 'timeout' }); } });
	const c = make(api, t);
	await c.start();
	await c.tick();
	await c.tick();
	await c.tick();
	assert.deepEqual([t.printed.length, c.state.jobs[0].state, c.state.alarm], [3, 'failed', true]);
	t.onPrint = async () => {};
	await c.retry(1);
	assert.deepEqual([c.state.jobs[0].state, c.state.alarm], ['sent', false]);
	await c.print(1);
	assert.equal(t.printed.length, 5);
	api.jobs.push(job(9, 'failed'));
	await c.dismiss(9);
	assert.equal(c.state.alarm, false);
});

test('tells listeners about every change', async () => {
	const c = make(fakeApi([job(1)]), fakeTransport());
	let changes = 0;
	const stop = c.onChange(() => changes++);
	await c.start();
	assert.ok(changes > 1);
	stop();
	const before = changes;
	await c.tick();
	assert.equal(changes, before);
});

test('orders parked for a tap print when the printer needs none', async () => {
	const api = fakeApi([job(1, 'needs_tap'), job(2)]);
	const t = fakeTransport();
	const c = make(api, t);
	await c.start();
	assert.deepEqual([t.printed.sort(), c.state.alarm], [['1', '2'], false]);
});

test('a refused action says why and is not a lost connection', async () => {
	const api = fakeApi([job(1, 'sent')]);
	const c = make(api, fakeTransport());
	await c.start();
	api.fail.print = { times: 1, error: () => http(404, 'Order not found.') };
	await c.print(1);
	assert.deepEqual([c.state.phase, c.state.alarm, c.state.refused], ['running', false, 'Order not found.']);
	await c.print(1);
	assert.equal(c.state.refused, '');
	api.fail.print = { times: 1, error: network };
	api.fail.poll = { times: 1, error: network };
	await c.print(1);
	assert.equal(c.state.phase, 'offline');
});
