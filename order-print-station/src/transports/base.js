import { ticketToBytes } from '../escpos.js';
import { canvasToBytes, drawTicket } from '../raster.js';

/** Codes: not_connected, write_failed, timeout, no_service, cancelled, unsupported, tap_expired. */
export class PrintError extends Error {
	constructor(code, cause) {
		super(cause?.message ? `${code}: ${cause.message}` : code, { cause });
		this.name = 'PrintError';
		this.code = code;
	}
}

export const WRITE_TIMEOUT = 10_000;

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Settles like the promise, or rejects with PrintError( 'timeout' ). */
export function withTimeout(promise, ms) {
	let timer;
	const late = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new PrintError('timeout')), ms);
	});
	return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

export const toBytes = (ticket, device) => (device.mode === 'image' ? canvasToBytes(drawTicket(ticket, { dots: device.paper === 80 ? 576 : 384 })) : ticketToBytes(ticket, { columns: device.columns }));

/**
 * What every way of printing shares: one ticket at a time, and news about the
 * connection. Subclasses implement send( ticket ).
 */
export class Transport {
	#tail = Promise.resolve();
	#listeners = new Set();
	connected = false;
	needsTap = false;
	name = '';

	constructor(device, env) {
		this.device = device;
		this.env = env;
		this.method = device.method;
	}

	onChange(listener) {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	setConnected(connected) {
		if (this.connected === connected) return;
		this.connected = connected;
		for (const listener of this.#listeners) listener(connected);
	}

	/** Resolves when every byte was accepted, rejects with a PrintError. */
	print(ticket) {
		const turn = this.#tail.then(() => this.send(ticket));
		this.#tail = turn.catch(() => {});
		return turn;
	}

	async connect() {}
	async reconnect() {
		return this.connected;
	}
	async disconnect() {}
}
