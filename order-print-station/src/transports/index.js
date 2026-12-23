import { PrintError } from './base.js';
import { BluetoothTransport } from './bluetooth.js';
import { RawbtTransport } from './rawbt.js';
import { SerialTransport } from './serial.js';
import { printOnPage, SystemTransport } from './system.js';

export { PrintError };

const TRANSPORTS = { bluetooth: BluetoothTransport, serial: SerialTransport, rawbt: RawbtTransport, system: SystemTransport };

export const browserEnv = () => ({
	bluetooth: navigator.bluetooth,
	serial: navigator.serial,
	location: window.location,
	userAgent: navigator.userAgent,
	isSecureContext: window.isSecureContext,
	/** Whether the browser still counts the last tap. */
	tapped: () => navigator.userActivation?.isActive ?? true,
	print: printOnPage,
});

/** Ways of printing this browser can use, best first. */
export function availableMethods({ bluetooth, serial, isSecureContext, userAgent = '' }) {
	return [
		isSecureContext && bluetooth && 'bluetooth',
		isSecureContext && serial && 'serial',
		/Android/i.test(userAgent) && 'rawbt',
		'system',
	].filter(Boolean);
}

export function createTransport(device, env) {
	const missing = { bluetooth: !env.bluetooth, serial: !env.serial }[device.method];
	if (missing || !TRANSPORTS[device.method]) throw new PrintError('unsupported');
	return new TRANSPORTS[device.method](device, env);
}
