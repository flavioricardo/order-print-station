import { PrintError, sleep, toBytes, Transport, withTimeout, WRITE_TIMEOUT } from './base.js';

// Known printer services. Star printers are left out: they do not speak ESC/POS.
const PROFILES = [
	{ service: '000018f0-0000-1000-8000-00805f9b34fb', characteristic: '00002af1-0000-1000-8000-00805f9b34fb' },
	{ service: '49535343-fe7d-4ae5-8fa9-9fafd205e455', characteristic: '49535343-8841-43f4-a8d4-ecbe34729bb3' },
];
const SERVICES = PROFILES.map((profile) => profile.service);
const FILTERS = [
	{ services: [SERVICES[0]] },
	{ name: 'BlueTooth Printer' },
	{ name: 'Printer001' },
	{ name: 'MPT-II' },
	{ namePrefix: 'TM-P' },
];
const BLOCK = 100;
const PAUSE = 20;

export class BluetoothTransport extends Transport {
	#printer = null;
	#characteristic = null;
	#reconnecting = null;

	/** Opens the browser's device chooser, so it must run inside a tap. */
	async connect({ all = false } = {}) {
		let printer;
		try {
			printer = await this.env.bluetooth.requestDevice({ ...(all ? { acceptAllDevices: true } : { filters: FILTERS }), optionalServices: SERVICES });
		} catch (error) {
			throw new PrintError(error.name === 'NotFoundError' ? 'cancelled' : 'not_connected', error);
		}
		if (this.#printer && this.#printer !== printer) await this.disconnect();
		if (this.#printer !== printer) {
			this.#printer = printer;
			printer.addEventListener('gattserverdisconnected', () => {
				if (this.#printer === printer) this.#lost();
			});
		}
		this.name = printer.name ?? '';
		await this.#link();
	}

	async #link() {
		const printer = this.#printer;
		let server;
		try {
			server = await printer.gatt.connect();
		} catch (error) {
			throw new PrintError('not_connected', error);
		}
		for (const { service, characteristic } of PROFILES) {
			try {
				this.#characteristic = await (await server.getPrimaryService(service)).getCharacteristic(characteristic);
				this.setConnected(true);
				return;
			} catch (error) {
				if (error.name !== 'NotFoundError') throw new PrintError('not_connected', error);
			}
		}
		this.#printer = null;
		printer.gatt.disconnect();
		throw new PrintError('no_service');
	}

	#lost() {
		this.#characteristic = null;
		this.setConnected(false);
	}

	/** Back to the printer already chosen in this tab. No chooser, no tap. */
	reconnect() {
		this.#reconnecting ??= (async () => {
			if (this.connected || !this.#printer) return this.connected;
			try {
				await this.#link();
				return true;
			} catch {
				return false;
			}
		})().finally(() => {
			this.#reconnecting = null;
		});
		return this.#reconnecting;
	}

	async disconnect() {
		const printer = this.#printer;
		this.#printer = null;
		printer?.gatt.disconnect();
		this.#lost();
	}

	async send(ticket) {
		const characteristic = this.#characteristic;
		if (!characteristic) throw new PrintError('not_connected');
		const bytes = toBytes(ticket, this.device);
		const confirmed = characteristic.properties.write;
		for (let at = 0; at < bytes.length; at += BLOCK) {
			const block = bytes.slice(at, at + BLOCK);
			try {
				await withTimeout(confirmed ? characteristic.writeValueWithResponse(block) : characteristic.writeValueWithoutResponse(block), WRITE_TIMEOUT);
			} catch (error) {
				if (error.code === 'timeout') {
					// The write is still pending and would block the next one.
					this.#printer?.gatt.disconnect();
					throw error;
				}
				throw new PrintError('write_failed', error);
			}
			if (this.#characteristic !== characteristic) throw new PrintError('write_failed');
			if (!confirmed) await sleep(PAUSE);
		}
	}
}
