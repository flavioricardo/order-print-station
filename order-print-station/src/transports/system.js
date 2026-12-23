import { ticketToElement } from '../html.js';
import { Transport } from './base.js';

const ID = 'opstation-print';

/** The system print window, or straight to paper when Chrome runs in kiosk printing mode. */
export class SystemTransport extends Transport {
	connected = true;

	constructor(device, env) {
		super(device, env);
		this.needsTap = !device.silentSystem;
	}

	send(ticket) {
		return this.env.print(ticket, this.device);
	}
}

/**
 * Puts the ticket on the page and prints only it. It stays until the next one:
 * phones say they finished printing before they read the page.
 */
export async function printOnPage(ticket, device) {
	if (!document.getElementById(ID)) {
		const style = document.createElement('style');
		style.textContent = `
			#${ID} { display: none; }
			@page { size: auto; margin: 0; }
			@media print {
				html, body { margin: 0 !important; padding: 0 !important; height: auto !important; min-height: 0 !important; background: #fff !important; }
				body > :not(#${ID}) { display: none !important; }
				#${ID} { display: block; }
			}`;
		const holder = document.createElement('div');
		holder.id = ID;
		document.head.append(style);
		document.body.append(holder);
	}
	document.getElementById(ID).replaceChildren(ticketToElement(ticket, device));
	window.print();
}
