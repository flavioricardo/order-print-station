import test from 'node:test';
import assert from 'node:assert/strict';
import { ticketToBytes, ticketToLines } from '../../order-print-station/src/escpos.js';
import { toAscii } from '../../order-print-station/src/text.js';
import { huge, ticket } from './fixtures.mjs';

const text = (t, columns = 32) => ticketToLines(t, { columns }).join('\n');
const letters = (list) => [...list.join('')].filter((c) => /[a-z0-9]/i.test(c)).sort().join('');

function values(t) {
	const pairs = [...t.totals, t.total, t.payment, ...t.customer, t.note].filter(Boolean);
	return [...t.marks, ...t.marks, t.shop, t.number, t.datetime, t.service_label, ...t.items.flatMap((i) => [`${i.qty}x`, i.name, i.total, ...i.details]), ...pairs.flatMap((p) => [p.label, p.value])].map((v) => toAscii(v, t.currency));
}

/** Splits what a printer receives into printed bytes and commands. */
function parse(bytes) {
	const out = { printed: [], sizes: [] };
	for (let i = 0; i < bytes.length; ) {
		const [a, b] = [bytes[i], bytes[i + 1]];
		if (a === 0x1b && b === 0x40) i += 2;
		else if (a === 0x1b && [0x74, 0x45, 0x61, 0x4d, 0x2d, 0x33, 0x52, 0x21].includes(b)) i += 3;
		else if (a === 0x1b && b === 0x32) i += 2;
		else if (a === 0x1c && b === 0x2e) i += 2;
		else if (a === 0x1d && b === 0x21) {
			out.sizes.push({ size: bytes[i + 2], at: out.printed.length });
			i += 3;
		} else if (a === 0x1d && b === 0x56) i += 3;
		else {
			assert.ok(a !== 0x1b && a !== 0x1d && a !== 0x1c, `unknown command ${a.toString(16)} ${b?.toString(16)} at ${i}`);
			out.printed.push(a);
			i++;
		}
	}
	return out;
}

test('nothing is wider than the paper, and nothing is cut', () => {
	for (const columns of [24, 32, 42, 48]) {
		const lines = ticketToLines(huge, { columns });
		assert.deepEqual(lines.filter((l) => l.length > columns), [], `${columns} columns`);
		assert.equal(letters(lines), letters(values(huge)), `${columns} columns`);
	}
});

test('follows the order of the design', () => {
	const out = text(ticket({ marks: ['REPRINT'] }));
	let at = -1;
	for (const part of ['REPRINT', 'Cantina', '#1042', 'December 22', 'DELIVERY', '2x Pizza', 'Size: Large', '1x Soda', 'Subtotal', 'Total', 'Payment method', 'Customer: Ana', 'Address: Rua Nova', 'Note: No onions', 'Ring twice', 'REPRINT']) {
		const next = out.indexOf(part, at + 1);
		assert.ok(next > at, `${part} is out of place in\n${out}`);
		at = next;
	}
});

test('prices sit at the right edge', () => {
	const line = ticketToLines(ticket(), { columns: 32 }).find((l) => l.startsWith('1x Soda'));
	assert.equal(line, '1x Soda'.padEnd(24) + 'EUR 3.00');
});

test('missing parts leave no empty labels', () => {
	const out = text(ticket({ service: null, service_label: '', payment: null, note: null, customer: [] }));
	assert.doesNotMatch(out, /null|undefined|DELIVERY|Note|Payment/);
	assert.doesNotMatch(out, /-{32}\n-{32}/);
});

test('bytes: resets the printer, plain ASCII only, big number and service', () => {
	const bytes = ticketToBytes(ticket({ note: { label: 'Note', value: 'a\x1bp\x00\x19 açaí 🍕' } }), { columns: 32 });
	assert.deepEqual([...bytes.slice(0, 2)], [0x1b, 0x40]);
	const { printed, sizes } = parse(bytes);
	assert.ok(printed.every((b) => b < 0x80 && (b >= 0x20 || b === 0x0a || b === 0x0d)));
	const big = sizes.filter((s, i) => s.size === 0x11 && sizes[i + 1]?.at !== s.at).map((s) => String.fromCharCode(...printed.slice(s.at)).trim().split(/\s/)[0]);
	assert.deepEqual(big, ['#1042', 'DELIVERY']);
	assert.match(Buffer.from(bytes).toString('latin1'), /\x1dV\x00[\r\n]*$/, 'ends by cutting');
});

test('bytes: the paper gets exactly the planned lines, at every width', () => {
	for (const columns of [48, 42, 40, 32, 30, 28, 24]) {
		for (const data of [huge, ticket({ sample: true, marks: ['TEST'] })]) {
			const { printed } = parse(ticketToBytes(data, { columns }));
			const onPaper = String.fromCharCode(...printed).split(/[\r\n]+/).map((l) => l.trimEnd()).filter(Boolean);
			assert.deepEqual(onPaper, ticketToLines(data, { columns }).map((l) => l.trimEnd()).filter(Boolean), `${columns} columns`);
		}
	}
});

test('centered text is centered', () => {
	const lines = ticketToLines(ticket(), { columns: 32 });
	assert.ok(lines.includes(' '.repeat(12) + 'Cantina'));
	assert.ok(lines.includes(' '.repeat(4) + 'DELIVERY'), 'big letters take two columns each');
});
