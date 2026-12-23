import ReceiptPrinterEncoder from '@point-of-sale/receipt-printer-encoder';
import { blocks, wrap } from './layout.js';
import { toAscii } from './text.js';

/** Blocks as lines that fit: { text, align, bold, big }. */
function layout(ticket, columns) {
	const ascii = (text) => toAscii(text, ticket.currency);
	const within = (width) => (text) => text.length <= width;
	const lines = [];
	for (const block of blocks(ticket)) {
		if (block.kind === 'rule') {
			// Hyphens: the drawing characters change with the printer's table.
			lines.push({ text: '-'.repeat(columns) });
		} else if (block.kind === 'line') {
			const indent = ' '.repeat(block.indent ?? 0);
			const width = block.big ? Math.floor(columns / 2) : columns - indent.length;
			lines.push(...wrap(ascii(block.text), within(width)).map((text) => ({ ...block, text: indent + text })));
		} else {
			const right = ascii(block.right).trim();
			const room = columns - right.length - 1;
			// A price too wide to share the line goes below, still at the right edge.
			const share = room >= columns / 3;
			const left = wrap(ascii(block.left), within(share ? room : columns));
			const first = share ? (left.shift() ?? '') : '';
			const texts = share ? [first.padEnd(columns - right.length) + right, ...left] : [...left, ...wrap(right, within(columns)).map((r) => r.padStart(columns))];
			lines.push(...texts.map((text) => ({ text, bold: block.bold })));
		}
	}
	return lines;
}

/** The printed lines, without commands. */
export const ticketToLines = (ticket, { columns }) => layout(ticket, columns).map((line) => line.text);

export function ticketToBytes(ticket, { columns }) {
	const encoder = new ReceiptPrinterEncoder({ language: 'esc-pos', columns, codepageMapping: 'epson' });
	encoder.initialize().codepage('auto');
	for (const { text, align = 'left', bold = false, big = false } of layout(ticket, columns)) {
		encoder.align(align).bold(bold).size(big ? 2 : 1, big ? 2 : 1).line(text);
	}
	return encoder.align('left').bold(false).size(1, 1).newline(3).cut().encode();
}
