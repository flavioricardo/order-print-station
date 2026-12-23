import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { availableMethods, createTransport } from '../../order-print-station/src/transports/index.js';
import { DEFAULT_DEVICE, loadDevice, saveDevice } from '../../order-print-station/src/device.js';
import { ticketToBytes } from '../../order-print-station/src/escpos.js';
import { ticket } from './fixtures.mjs';

const GENERIC = ['000018f0-0000-1000-8000-00805f9b34fb', '00002af1-0000-1000-8000-00805f9b34fb'];
const EPSON = ['49535343-fe7d-4ae5-8fa9-9fafd205e455', '49535343-8841-43f4-a8d4-ecbe34729bb3'];
const device = (over) => ({ ...DEFAULT_DEVICE, ...over });
const bytes = (t = ticket()) => Buffer.from(ticketToBytes(t, { columns: 32 }));
const code = (expected) => (error) => error.name === 'PrintError' && error.code === expected;
const settle = () => new Promise((r) => setImmediate(r));

/** A Bluetooth printer that keeps what it receives. */
function fakeBluetooth({ profile = GENERIC, props = { write: true }, onWrite = async () => {}, cancel = false } = {}) {
	const fake = { chunks: [], modes: [], picks: [], connects: 0, down: false };
	const characteristic = {
		properties: props,
		writeValueWithResponse: async (v) => { fake.modes.push('with'); fake.chunks.push(Buffer.from(v)); await onWrite(fake.chunks.length); },
		writeValueWithoutResponse: async (v) => { fake.modes.push('without'); fake.chunks.push(Buffer.from(v)); await onWrite(fake.chunks.length); },
	};
	const target = new EventTarget();
	const gatt = {
		connected: false,
		connect: async () => {
			fake.connects++;
			if (fake.down) throw new DOMException('out of range', 'NetworkError');
			gatt.connected = true;
			return gatt;
		},
		disconnect: () => { gatt.connected = false; target.dispatchEvent(new Event('gattserverdisconnected')); },
		getPrimaryService: async (uuid) => {
			if (uuid !== profile[0]) throw new DOMException('no service', 'NotFoundError');
			return { getCharacteristic: async (c) => { if (c !== profile[1]) throw new DOMException('no char', 'NotFoundError'); return characteristic; } };
		},
	};
	const printer = Object.assign(target, { id: 'p1', name: 'MPT-II', gatt });
	fake.drop = () => gatt.disconnect();
	fake.received = () => Buffer.concat(fake.chunks);
	fake.requestDevice = async (options) => {
		fake.picks.push(options);
		if (cancel) throw new DOMException('User cancelled', 'NotFoundError');
		return printer;
	};
	return fake;
}

const bt = (fake) => createTransport(device({ method: 'bluetooth' }), { bluetooth: fake, isSecureContext: true });

test('bluetooth: every byte arrives, in order, in small blocks', async () => {
	for (const profile of [GENERIC, EPSON]) {
		const fake = fakeBluetooth({ profile });
		const t = bt(fake);
		assert.equal(t.connected, false);
		await t.connect();
		assert.deepEqual([t.connected, t.name, t.needsTap], [true, 'MPT-II', false]);
		await t.print(ticket());
		assert.deepEqual(fake.received(), bytes());
		assert.ok(fake.chunks.length > 2 && fake.chunks.every((c) => c.length <= 100));
		assert.ok(fake.modes.every((m) => m === 'with'));
	}
});

test('bluetooth: a write that fails stops the ticket and says so', async () => {
	const fake = fakeBluetooth({ onWrite: async (n) => { if (n === 3) throw new Error('GATT error'); } });
	const t = bt(fake);
	await t.connect();
	await assert.rejects(t.print(ticket()), code('write_failed'));
	assert.equal(fake.chunks.length, 3);
});

test('bluetooth: a printer that stops answering times out', async () => {
	const fake = fakeBluetooth({ onWrite: () => new Promise(() => {}) });
	const t = bt(fake);
	await t.connect();
	mock.timers.enable({ apis: ['setTimeout'] });
	try {
		const failed = assert.rejects(t.print(ticket()), code('timeout'));
		await settle();
		mock.timers.tick(10_000);
		await failed;
	} finally {
		mock.timers.reset();
	}
	assert.equal(fake.chunks.length, 1);
});

test('bluetooth: two tickets never mix', async () => {
	const fake = fakeBluetooth({ onWrite: () => new Promise((r) => setTimeout(r, 1)) });
	const t = bt(fake);
	await t.connect();
	const second = ticket({ number: '1043' });
	await Promise.all([t.print(ticket()), t.print(second)]);
	assert.deepEqual(fake.received(), Buffer.concat([bytes(), bytes(second)]));
});

test('bluetooth: a failed ticket does not block the next', async () => {
	const fake = fakeBluetooth({ onWrite: async (n) => { if (n === 1) throw new Error('GATT error'); } });
	const t = bt(fake);
	await t.connect();
	const [a, b] = await Promise.allSettled([t.print(ticket()), t.print(ticket())]);
	assert.deepEqual([a.status, b.status], ['rejected', 'fulfilled']);
});

test('bluetooth: printers without confirmation get paced writes', async () => {
	const at = [];
	const fake = fakeBluetooth({ props: { write: false, writeWithoutResponse: true }, onWrite: async () => { at.push(performance.now()); } });
	const t = bt(fake);
	await t.connect();
	await t.print(ticket());
	assert.ok(fake.modes.every((m) => m === 'without'));
	assert.deepEqual(fake.received(), bytes());
	assert.ok(at.slice(1).every((time, i) => time - at[i] >= 15), 'about 20 ms between blocks');
});

test('bluetooth: a drop is reported and mended without choosing again', async () => {
	const fake = fakeBluetooth();
	const t = bt(fake);
	const seen = [];
	t.onChange(() => seen.push(t.connected));
	await t.connect();
	fake.drop();
	assert.deepEqual([t.connected, seen], [false, [true, false]]);
	await assert.rejects(t.print(ticket()), code('not_connected'));
	fake.down = true;
	assert.equal(await t.reconnect(), false);
	fake.down = false;
	assert.equal(await t.reconnect(), true);
	assert.equal(fake.picks.length, 1);
	await t.print(ticket());
	assert.deepEqual(fake.received(), bytes());
});

test('bluetooth: a drop in the middle fails the ticket', async () => {
	const fake = fakeBluetooth({ onWrite: async (n) => { if (n === 2) { fake.drop(); throw new DOMException('gone', 'NetworkError'); } } });
	const t = bt(fake);
	await t.connect();
	await assert.rejects(t.print(ticket()), code('write_failed'));
	assert.equal(fake.chunks.length, 2);
});

test('bluetooth: asked to disconnect, it stays disconnected', async () => {
	const fake = fakeBluetooth();
	const t = bt(fake);
	await t.connect();
	await t.disconnect();
	assert.equal(t.connected, false);
	assert.equal(await t.reconnect(), false);
	assert.equal(fake.connects, 1);
});

test('bluetooth: choosing', async () => {
	await assert.rejects(bt(fakeBluetooth({ cancel: true })).connect(), code('cancelled'));
	const unknown = fakeBluetooth({ profile: ['x', 'y'] });
	await assert.rejects(bt(unknown).connect(), code('no_service'));
	const fake = fakeBluetooth();
	await bt(fake).connect();
	await bt(fake).connect({ all: true });
	assert.ok(fake.picks[0].filters.some((f) => f.services?.includes(GENERIC[0])));
	assert.ok(fake.picks[0].filters.some((f) => f.namePrefix === 'TM-P'));
	assert.equal(fake.picks[1].acceptAllDevices, true);
	for (const pick of fake.picks) assert.deepEqual([...pick.optionalServices].sort(), [GENERIC[0], EPSON[0]].sort());
});

/** A serial port that keeps what it receives. */
function fakeSerial({ onWrite = async () => {}, known = 0, cancel = false } = {}) {
	const fake = { opened: [], chunks: [], picks: 0 };
	const port = () => {
		const p = Object.assign(new EventTarget(), {
			writable: null,
			getInfo: () => ({}),
			open: async (options) => {
				if (p.writable) throw new DOMException('already open', 'InvalidStateError');
				fake.opened.push(options);
				p.writable = new WritableStream({ write: async (chunk) => { fake.chunks.push(Buffer.from(chunk)); await onWrite(fake.chunks.length); } });
			},
			close: async () => {
				if (p.writable?.locked) throw new TypeError('Cannot cancel a locked stream');
				p.writable = null;
			},
		});
		return p;
	};
	const ports = Array.from({ length: known }, port);
	fake.requestPort = async () => {
		fake.picks++;
		if (cancel) throw new DOMException('No port selected', 'NotFoundError');
		ports.push(port());
		return ports.at(-1);
	};
	fake.getPorts = async () => ports;
	fake.ports = ports;
	fake.received = () => Buffer.concat(fake.chunks);
	return fake;
}

const serial = (fake, over) => createTransport(device({ method: 'serial', ...over }), { serial: fake, isSecureContext: true });

test('serial: opens at the chosen speed and sends every byte', async () => {
	const fake = fakeSerial();
	const t = serial(fake, { baud: 115200 });
	await t.connect();
	await t.print(ticket());
	await t.print(ticket());
	assert.equal(fake.opened[0].baudRate, 115200);
	assert.deepEqual(fake.received(), Buffer.concat([bytes(), bytes()]));
});

test('serial: failures surface, and the port can be opened again', async () => {
	let broken = true;
	const fake = fakeSerial({ onWrite: async () => { if (broken) throw new Error('unplugged'); } });
	const t = serial(fake);
	await t.connect();
	await assert.rejects(t.print(ticket()), code('write_failed'));
	assert.equal(t.connected, false);
	broken = false;
	assert.equal(await t.reconnect(), true);
	await t.print(ticket());
});

test('serial: a port that stops accepting times out', async () => {
	const fake = fakeSerial({ onWrite: () => new Promise(() => {}) });
	const t = serial(fake);
	await t.connect();
	mock.timers.enable({ apis: ['setTimeout'] });
	try {
		const failed = assert.rejects(t.print(ticket()), code('timeout'));
		await settle();
		mock.timers.tick(10_000);
		await failed;
	} finally {
		mock.timers.reset();
	}
});

test('serial: disconnecting in the middle of a ticket lets the port open again', async () => {
	let release;
	const fake = fakeSerial({ onWrite: (n) => (n === 1 ? new Promise((r) => { release = r; }) : undefined) });
	const t = serial(fake);
	await t.connect();
	const failed = assert.rejects(t.print(ticket()), code('write_failed'));
	await settle();
	const gone = t.disconnect();
	release();
	await gone;
	await failed;
	fake.requestPort = async () => fake.ports[0];
	await t.connect();
	assert.equal(t.connected, true);
	await t.print(ticket());
	assert.equal(t.connected, true, 'the old failure does not close the new connection');
});

test('serial: finds the port again after a reload only when there is no doubt', async () => {
	const one = fakeSerial({ known: 1 });
	assert.equal(await serial(one).reconnect(), true);
	assert.equal(one.picks, 0);
	assert.equal(await serial(fakeSerial({ known: 2 })).reconnect(), false);
	assert.equal(await serial(fakeSerial()).reconnect(), false);
	await assert.rejects(serial(fakeSerial({ cancel: true })).connect(), code('cancelled'));
});

test('serial: an unplugged cable is reported', async () => {
	const fake = fakeSerial();
	const t = serial(fake);
	await t.connect();
	let changed = 0;
	t.onChange(() => changed++);
	fake.ports[0].dispatchEvent(new Event('disconnect'));
	assert.deepEqual([t.connected, changed], [false, 1]);
});

test('RawBT: hands the bytes to the app and needs a tap', async () => {
	const location = { href: '' };
	const t = createTransport(device({ method: 'rawbt' }), { location, userAgent: 'Android' });
	assert.deepEqual([t.needsTap, t.connected], [true, true]);
	await t.print(ticket());
	const [, data] = location.href.match(/^intent:base64,([^#]+)#Intent;scheme=rawbt;package=ru\.a402d\.rawbtprinter;end;$/);
	assert.deepEqual(Buffer.from(data, 'base64'), bytes());
});

test('RawBT: never claims to have sent when the tap is too old for the browser', async () => {
	const location = { href: '' };
	const t = createTransport(device({ method: 'rawbt' }), { location, userAgent: 'Android', tapped: () => false });
	await assert.rejects(t.print(ticket()), code('tap_expired'));
	assert.equal(location.href, '');
});

test('system: a tap unless the device prints silently', async () => {
	const shown = [];
	const env = { print: async (t, d) => { shown.push([t.number, d.paper]); } };
	assert.equal(createTransport(device({ method: 'system' }), env).needsTap, true);
	const t = createTransport(device({ method: 'system', silentSystem: true, paper: 80 }), env);
	assert.equal(t.needsTap, false);
	await t.print(ticket());
	assert.deepEqual(shown, [['1042', 80]]);
});

test('only offers what this browser can do', () => {
	const android = 'Mozilla/5.0 (Linux; Android 16) Chrome/143';
	const chrome = { bluetooth: {}, serial: {}, isSecureContext: true, userAgent: 'Windows Chrome' };
	assert.deepEqual(availableMethods(chrome), ['bluetooth', 'serial', 'system']);
	assert.deepEqual(availableMethods({ bluetooth: {}, isSecureContext: true, userAgent: android }), ['bluetooth', 'rawbt', 'system']);
	assert.deepEqual(availableMethods({ ...chrome, isSecureContext: false }), ['system']);
	assert.deepEqual(availableMethods({ isSecureContext: false, userAgent: android }), ['rawbt', 'system']);
	assert.deepEqual(availableMethods({ isSecureContext: true, userAgent: 'iPhone Safari' }), ['system']);
	assert.throws(() => createTransport(device({ method: 'serial' }), { isSecureContext: true }), code('unsupported'));
});

test('device settings survive a reload and blocked storage', () => {
	const box = new Map();
	const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
	const first = loadDevice(storage);
	assert.deepEqual({ ...first, deviceId: '' }, { ...DEFAULT_DEVICE, deviceId: '' });
	assert.match(first.deviceId, /^[0-9a-f]{8}-[0-9a-f]{4}-4/);
	assert.equal(loadDevice(storage).deviceId, first.deviceId);
	saveDevice({ ...first, paper: 80, columns: 48 }, storage);
	assert.equal(loadDevice(storage).columns, 48);
	box.set([...box.keys()][0], '{broken');
	assert.equal(loadDevice(storage).paper, 58);
	const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
	const memory = loadDevice(blocked);
	saveDevice({ ...memory, paper: 80 }, blocked);
	assert.deepEqual([loadDevice(blocked).paper, loadDevice(blocked).deviceId], [80, memory.deviceId]);
});
