// Draws the ticket as a picture, for printers and alphabets text mode cannot serve.
import ReceiptPrinterEncoder from '@point-of-sale/receipt-printer-encoder';
import { blocks, wrap } from './layout.js';

const SIZE = 24;
const MARGIN = 4;
const RTL = /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u;

const font = ({ bold, big }) => `${bold ? 'bold ' : ''}${big ? SIZE * 2 : SIZE}px system-ui, sans-serif`;

/** Turns blocks into positioned text: { text, x, y, align, font } and rules. */
function place(ticket, width, ctx) {
	const items = [];
	const inner = width - 2 * MARGIN;
	let y = MARGIN;
	const measure = (text) => {
		// Ink may go past the advance width, as in italics and some scripts.
		const m = ctx.measureText(text);
		return Math.max(m.width, m.actualBoundingBoxRight, m.actualBoundingBoxLeft);
	};
	const put = (text, block, align) => {
		const rtl = RTL.test(text);
		const side = align ?? block.align ?? (rtl ? 'right' : 'left');
		const indent = (block.indent ?? 0) * (SIZE / 2);
		const x = { left: MARGIN + indent, center: width / 2, right: width - MARGIN - (align ? 0 : indent) }[side];
		items.push({ text, x, y, align: side, font: font(block), rtl });
	};
	for (const block of blocks(ticket)) {
		if (block.kind === 'rule') {
			items.push({ rule: true, y: y + 6 });
			y += 14;
			continue;
		}
		if (block.kind === 'ruler') {
			put('◀', block, 'left');
			put('▶', block, 'right');
			y += Math.ceil(SIZE * 1.3);
			continue;
		}
		ctx.font = font(block);
		const step = Math.ceil((block.big ? SIZE * 2 : SIZE) * 1.3);
		const within = (room) => (text) => measure(text) <= room;
		if (block.kind !== 'pair') {
			for (const text of wrap(block.text, within(inner - (block.indent ?? 0) * (SIZE / 2)))) {
				put(text, block);
				y += step;
			}
			continue;
		}
		const rightWidth = measure(block.right);
		const room = inner - rightWidth - SIZE / 2;
		const share = room >= inner / 3;
		const left = wrap(block.left, within(share ? room : inner));
		if (share) put(block.right, block, 'right');
		for (const text of left) {
			put(text, block, 'left');
			y += step;
		}
		if (!share) {
			for (const text of wrap(block.right, within(inner))) {
				put(text, block, 'right');
				y += step;
			}
		} else if (!left.length) {
			y += step;
		}
	}
	return { items, height: Math.ceil((y + MARGIN) / 8) * 8 };
}

/**
 * @param {object} ticket
 * @param {{ dots: number }} options 384 for 58 mm paper, 576 for 80 mm.
 * @returns {HTMLCanvasElement} Black and white only.
 */
export function drawTicket(ticket, { dots }) {
	const canvas = document.createElement('canvas');
	canvas.width = dots;
	const { items, height } = place(ticket, dots, canvas.getContext('2d'));
	canvas.height = height;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.fillStyle = '#fff';
	ctx.fillRect(0, 0, dots, height);
	ctx.fillStyle = '#000';
	ctx.textBaseline = 'top';
	for (const item of items) {
		if (item.rule) {
			ctx.fillRect(MARGIN, item.y, dots - 2 * MARGIN, 2);
			continue;
		}
		ctx.font = item.font;
		ctx.textAlign = item.align;
		ctx.direction = item.rtl ? 'rtl' : 'ltr';
		ctx.fillText(item.text, item.x, item.y);
	}
	// A printer has no gray: what is dark enough is ink.
	const image = ctx.getImageData(0, 0, dots, height);
	const px = image.data;
	for (let i = 0; i < px.length; i += 4) {
		const ink = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 160;
		px[i] = px[i + 1] = px[i + 2] = ink ? 0 : 255;
	}
	ctx.putImageData(image, 0, 0);
	return canvas;
}

export function canvasToBytes(canvas) {
	const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
	return new ReceiptPrinterEncoder({ language: 'esc-pos', imageMode: 'raster', width: canvas.width / 12 })
		.initialize()
		.image(image, { width: canvas.width, height: canvas.height, algorithm: 'threshold' })
		.newline(3)
		.cut()
		.encode();
}
