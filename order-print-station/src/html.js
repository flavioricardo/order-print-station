// The ticket as a page, for the system print window.
import { blocks } from './layout.js';

const el = (tag, style, text) => {
	const node = document.createElement(tag);
	Object.assign(node.style, style);
	// Never innerHTML: names and notes come from customers.
	if (text !== undefined) node.textContent = text;
	return node;
};

/** @returns {HTMLElement} */
export function ticketToElement(ticket, { paper }) {
	const root = el('div', {
		boxSizing: 'border-box', width: `${paper}mm`, padding: '2mm 3mm', background: '#fff', color: '#000',
		font: '12px/1.35 system-ui, sans-serif', overflowWrap: 'anywhere',
	});
	root.className = 'opstation-ticket';
	for (const block of blocks(ticket)) {
		if (block.kind === 'rule') {
			root.append(el('div', { borderTop: '1px dashed #000', margin: '1.5mm 0' }));
			continue;
		}
		const weight = block.bold ? '700' : '400';
		if (block.kind === 'ruler') continue;
		if (block.kind !== 'pair') {
			const line = el('div', { fontWeight: weight, textAlign: block.align ?? 'start', fontSize: block.big ? '22px' : '', paddingInlineStart: block.indent ? '3mm' : '' }, block.text);
			line.dir = 'auto';
			root.append(line);
			continue;
		}
		const row = el('div', { display: 'flex', gap: '2mm', fontWeight: weight });
		const left = el('span', { flex: '1', minWidth: '0' }, block.left);
		left.dir = 'auto';
		row.append(left, el('span', { maxWidth: '60%', textAlign: 'right' }, block.right));
		root.append(row);
	}
	return root;
}
