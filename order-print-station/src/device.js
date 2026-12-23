// Settings of this device. They live in the browser because the printer belongs
// to the device, not to the shop.

const KEY = 'opstation-device';

export const DEFAULT_DEVICE = Object.freeze({ deviceId: '', method: '', paper: 58, columns: 32, mode: 'text', silentSystem: false, baud: 9600 });

/** crypto.randomUUID() does not exist on pages without HTTPS. */
export const uuid = () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));

/** Kept for browsers that block storage: settings last until the page closes. */
let memory = null;

const browserStorage = () => {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
};

export function saveDevice(device, storage = browserStorage()) {
	memory = device;
	try {
		storage.setItem(KEY, JSON.stringify(device));
	} catch {
		// Storage is blocked: memory has it.
	}
}

export function loadDevice(storage = browserStorage()) {
	let saved = null;
	try {
		saved = JSON.parse(storage.getItem(KEY) || '{}');
	} catch (error) {
		saved = error instanceof SyntaxError ? {} : memory;
	}
	const device = { ...DEFAULT_DEVICE, ...saved };
	if (!device.deviceId) {
		device.deviceId = uuid();
		saveDevice(device, storage);
	}
	return device;
}
