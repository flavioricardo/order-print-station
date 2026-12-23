// What a ticket says and in which order. Text, image and HTML draw these blocks.

const line = (text, style = {}) => ({ kind: 'line', text, ...style });
const pair = ({ label, value }, style = {}) => ({ kind: 'pair', left: label, right: value, ...style });

/** "Label: value", with the next lines of the value indented below. */
const labelled = ({ label, value }) => value.split('\n').map((text, i) => (i ? line(text, { indent: 2 }) : line(`${label}: ${text}`)));

export function blocks(ticket) {
	const marks = ticket.marks.map((mark) => line(`*** ${mark} ***`, { align: 'center', bold: true }));
	const sections = [
		[
			...marks,
			line(ticket.shop, { align: 'center', bold: true }),
			line(`#${ticket.number}`, { align: 'center', bold: true, big: true }),
			line(ticket.datetime, { align: 'center' }),
		],
		// Only on the test print: what fits a line, and the letters of the shop.
		ticket.sample ? [{ kind: 'ruler', text: '1234567890' }, ...(ticket.alphabet ? [{ kind: 'alphabet', text: ticket.alphabet }] : [])] : [],
		ticket.service_label ? [line(ticket.service_label, { align: 'center', bold: true, big: true })] : [],
		ticket.items.flatMap((item) => [
			pair({ label: `${item.qty}x ${item.name}`, value: item.total }),
			...item.details.flatMap((detail) => detail.split('\n')).map((detail) => line(detail, { indent: 2 })),
		]),
		[...ticket.totals.map((row) => pair(row)), pair(ticket.total, { bold: true })],
		[...(ticket.payment ? labelled(ticket.payment) : []), ...ticket.customer.flatMap(labelled), ...(ticket.note ? labelled(ticket.note) : [])],
		marks,
	];
	return sections
		.map((section) => section.filter((block) => block.kind === 'pair' || block.text.trim()))
		.filter((section) => section.length)
		.flatMap((section, i) => (i ? [{ kind: 'rule' }, ...section] : section));
}

/**
 * Breaks text at spaces, and inside a word only when it does not fit a line.
 *
 * @param {string} text
 * @param {(text: string) => boolean} fits
 * @returns {string[]}
 */
export function wrap(text, fits) {
	const lines = [];
	let current = '';
	for (const word of text.split(/\s+/).filter(Boolean)) {
		const joined = current ? `${current} ${word}` : word;
		if (fits(joined)) {
			current = joined;
			continue;
		}
		if (current) lines.push(current);
		current = '';
		for (const letter of word) {
			if (current && !fits(current + letter)) {
				lines.push(current);
				current = '';
			}
			current += letter;
		}
	}
	if (current) lines.push(current);
	return lines;
}
