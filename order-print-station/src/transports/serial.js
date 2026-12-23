import { PrintError, toBytes, Transport, withTimeout, WRITE_TIMEOUT } from './base.js';

// Small blocks, so a slow port still answers well within the time limit.
const BLOCK = 256;

export class SerialTransport extends Transport {
	#port = null;
	#writer = null;
	#wanted = true;
	#closing = null;
	#reconnecting = null;

	/** Opens the browser's port chooser, so it must run inside a tap. */
	async connect() {
		let port;
		try {
			port = await this.env.serial.requestPort();
		} catch (error) {
			throw new PrintError(error.name === 'NotFoundError' ? 'cancelled' : 'not_connected', error);
		}
		if (this.connected && port === this.#port) return;
		await this.#release();
		this.#wanted = true;
		await this.#open(port);
	}

	async #open(port) {
		await this.#closing;
		try {
			await port.open({ baudRate: this.device.baud });
		} catch (error) {
			throw new PrintError('not_connected', error);
		}
		if (this.#port !== port) {
			this.#port = port;
			port.addEventListener('disconnect', () => {
				if (this.#port === port) this.#release();
			});
		}
		const { usbVendorId, usbProductId } = port.getInfo();
		this.name = usbVendorId ? `USB ${usbVendorId.toString(16)}:${usbProductId.toString(16)}` : '';
		this.setConnected(true);
	}

	/** Closes the port but remembers it. Never waits long: a stuck port may not close. */
	#release() {
		if (!this.connected) return this.#closing;
		this.setConnected(false);
		const port = this.#port;
		// A port does not close while a writer holds it.
		const writer = this.#writer;
		this.#writer = null;
		writer?.closed.catch(() => {});
		writer?.abort().catch(() => {});
		writer?.releaseLock();
		this.#closing = withTimeout(Promise.resolve().then(() => port.close()), 2000).catch(() => {});
		return this.#closing;
	}

	/** The port of this tab or, after a reload, the only one this site may use. */
	reconnect() {
		this.#reconnecting ??= (async () => {
			if (this.connected || !this.#wanted) return this.connected;
			try {
				const known = await this.env.serial.getPorts();
				const port = known.includes(this.#port) ? this.#port : known.length === 1 ? known[0] : null;
				if (!port) return false;
				await this.#open(port);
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
		this.#wanted = false;
		await this.#release();
	}

	async send(ticket) {
		if (!this.connected) throw new PrintError('not_connected');
		const bytes = toBytes(ticket, this.device);
		let writer;
		try {
			writer = this.#port.writable.getWriter();
			this.#writer = writer;
			for (let at = 0; at < bytes.length; at += BLOCK) {
				await withTimeout(writer.write(bytes.slice(at, at + BLOCK)), WRITE_TIMEOUT);
				if (this.#writer !== writer) throw new PrintError('write_failed');
			}
			writer.releaseLock();
			this.#writer = null;
		} catch (error) {
			// Already released: the port may be open again, for the next ticket.
			if (this.#writer === (writer ?? null)) this.#release();
			throw error instanceof PrintError ? error : new PrintError('write_failed', error);
		}
	}
}
