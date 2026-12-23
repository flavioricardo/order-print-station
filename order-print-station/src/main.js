import { createAlarm } from './alarm.js';
import { createApi } from './api.js';
import { createController } from './controller.js';
import { loadDevice, saveDevice, uuid } from './device.js';
import { availableMethods, browserEnv, createTransport } from './transports/index.js';
import { createUi } from './ui.js';

const config = window.opstationConfig;
const env = browserEnv();
const methods = availableMethods(env);
let device = loadDevice();
if (!methods.includes(device.method)) device = { ...device, method: '' };

const makeTransport = () => (device.method ? createTransport(device, env) : null);
let transport = makeTransport();

const controller = createController({
	api: createApi(window.wp.apiFetch),
	transport,
	stationId: uuid(),
	deviceId: device.deviceId,
	name: deviceName(),
});

function deviceName() {
	const system = [[/iPhone|iPad/, 'iPhone or iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/Mac OS/, 'Mac'], [/CrOS/, 'Chromebook'], [/Linux/, 'Linux']].find(([pattern]) => pattern.test(navigator.userAgent));
	return `${config.user} (${system?.[1] ?? 'web'})`;
}

const alarm = createAlarm();
controller.onChange((state) => alarm.set(state.alarm));

let awake = null;
let asking = false;
async function keepAwake() {
	if (document.visibilityState !== 'visible' || asking || (awake && !awake.released)) return;
	asking = true;
	try {
		awake = await navigator.wakeLock?.request('screen');
	} catch {
		// Low battery or not supported: the screen may turn off.
	} finally {
		asking = false;
	}
}
// The browser drops the lock whenever the page is hidden.
controller.onChange((state) => {
	if (state.phase === 'running') keepAwake();
});

createUi({
	root: document.getElementById('opstation-root'),
	config,
	controller,
	methods,
	env,
	getDevice: () => device,
	getTransport: () => transport,
	setDevice(changes) {
		const before = device;
		device = { ...device, ...changes };
		saveDevice(device);
		if (['method', 'baud', 'silentSystem'].some((key) => before[key] !== device[key])) transport = makeTransport();
		else if (transport) transport.device = device;
		controller.setTransport(transport);
	},
	/** Runs inside the Start tap: sound and screen lock need one. */
	unlock() {
		alarm.unlock();
		keepAwake();
	},
});

const tick = () => controller.tick();
const tickHere = () => setInterval(tick, 10_000);
try {
	const ticker = new Worker(config.urls.ticker);
	ticker.onmessage = tick;
	// A security plugin or a missing file blocks it without throwing.
	ticker.addEventListener('error', tickHere, { once: true });
} catch {
	tickHere();
}
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'visible') controller.tick();
});
window.addEventListener('online', () => controller.tick());
controller.tick();
