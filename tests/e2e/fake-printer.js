// A Bluetooth printer inside the page. Keeps every ticket it receives.
(() => {
	const chunks = [];
	const printer = {
		/** Whole tickets, as text. A ticket ends when the paper is cut. */
		get jobs() {
			return String.fromCharCode(...chunks.flat()).split('\x1dV\x00').slice(0, -1);
		},
		/** Everything received, whole or not. */
		get received() { return String.fromCharCode(...chunks.flat()); },
		picks: 0,
		/** Blocks accepted before the next write fails and the link drops. */
		failAfter: null,
		down: false,
		drop() { gatt.disconnect(); },
		restore() { this.down = false; this.failAfter = null; },
	};
	const device = new EventTarget();
	const characteristic = {
		properties: { write: true },
		async writeValueWithResponse(block) {
			await new Promise((resolve) => setTimeout(resolve, 2));
			if (printer.failAfter !== null && printer.failAfter-- <= 0) {
				printer.failAfter = null;
				gatt.disconnect();
				throw new DOMException('GATT operation failed', 'NetworkError');
			}
			chunks.push([...new Uint8Array(block.buffer ?? block, block.byteOffset ?? 0, block.byteLength)]);
		},
	};
	const gatt = {
		connected: false,
		async connect() {
			if (printer.down) throw new DOMException('Out of range', 'NetworkError');
			this.connected = true;
			return this;
		},
		disconnect() {
			if (!this.connected) return;
			this.connected = false;
			device.dispatchEvent(new Event('gattserverdisconnected'));
		},
		getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }),
	};
	Object.assign(device, { id: 'fake', name: 'MPT-II', gatt });
	Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => { printer.picks++; return device; } }, configurable: true });
	window.__printer = printer;
	if (!localStorage.getItem('opstation-device')) localStorage.setItem('opstation-device', JSON.stringify({ method: 'bluetooth' }));
})();
