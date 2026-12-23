// Plain letters for printers. Character tables change from printer to printer,
// and only ASCII comes out right on all of them.

const LOST = '\ufffd';

const PLAIN = {
	'‘': "'", '’': "'", '‚': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"',
	'–': '-', '—': '-', '−': '-', '‐': '-', '‑': '-', '×': 'x', '•': '*', '·': '.', '⁄': '/',
	ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ð: 'd', þ: 'th', ı: 'i',
};

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function convert(text, currency) {
	let out = String(text);
	const { code, symbol } = currency ?? {};
	if (symbol && /[^\x00-\x7f]/.test(symbol)) {
		// A sign made of letters, such as zł, is also part of ordinary names.
		const sign = /\p{L}/u.test(symbol) ? `(?<!\\p{L})${escapeRegExp(symbol)}(?!\\p{L})` : escapeRegExp(symbol);
		out = out
			.replace(new RegExp(`(?<=\\d)${sign}`, 'gu'), ` ${code}`)
			.replace(new RegExp(`${sign}(?=\\d)`, 'gu'), `${code} `)
			.replace(new RegExp(sign, 'gu'), code);
	}
	return out
		// Text typed by a customer: a raw control byte would be a printer command.
		.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ')
		.normalize('NFKD')
		.replace(/[\p{Diacritic}\p{Mn}\p{Cf}]/gu, (c) => (c.charCodeAt(0) < 0x80 ? c : ''))
		.replace(/[^\x00-\x7f]/gu, (c) => PLAIN[c] ?? LOST);
}

/** One line of text as ASCII. What has no equivalent becomes "?". */
export const toAscii = (text, currency) => convert(text, currency).replaceAll(LOST, '?');

const strings = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);

/** Whether text mode would print "?" in place of some letter. */
export function losesText({ currency, ...ticket }) {
	return strings(ticket).some((s) => convert(s.replaceAll(LOST, ''), currency).includes(LOST));
}
