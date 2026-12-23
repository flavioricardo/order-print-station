import { PrintError, toBytes, Transport } from './base.js';

/** Hands the ticket to the RawBT app on Android. The app does not answer back. */
export class RawbtTransport extends Transport {
	connected = true;
	needsTap = true;
	name = 'RawBT';

	async send(ticket) {
		// Chrome silently ignores app links a few seconds after the tap, as on a slow network.
		if (this.env.tapped?.() === false) throw new PrintError('tap_expired');
		let binary = '';
		for (const byte of toBytes(ticket, this.device)) binary += String.fromCharCode(byte);
		this.env.location.href = `intent:base64,${btoa(binary)}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`;
	}
}
