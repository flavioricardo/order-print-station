export const eur = { code: 'EUR', symbol: '€' };

export const ticket = (over = {}) => ({
	shop: 'Cantina',
	number: '1042',
	datetime: 'December 22, 2026 7:32 pm',
	service: 'delivery',
	service_label: 'DELIVERY',
	items: [
		{ qty: 2, name: 'Pizza Margherita', details: ['Size: Large'], total: '€24.00' },
		{ qty: 1, name: 'Soda', details: [], total: '€3.00' },
	],
	totals: [{ label: 'Subtotal', value: '€27.00' }],
	total: { label: 'Total', value: '€27.00' },
	payment: { label: 'Payment method', value: 'Cash' },
	customer: [{ label: 'Customer', value: 'Ana' }, { label: 'Address', value: 'Rua Nova, 5\nSantos' }],
	note: { label: 'Note', value: 'No onions\nRing twice' },
	currency: eur,
	marks: [],
	sample: false,
	...over,
});

export const huge = ticket({
	marks: ['REPRINT', 'POSSIBLE DUPLICATE'],
	shop: 'A shop with a really long name that goes on and on',
	items: Array.from({ length: 60 }, (_, i) => ({ qty: i + 1, name: i % 2 ? 'x'.repeat(200) : 'many words '.repeat(18), details: ['Extra: ' + 'y'.repeat(70)], total: 'R$ 123.456,78' })),
	totals: [{ label: 'A fee with a very long label here', value: 'R$ 999.999,99' }],
	total: { label: 'Total', value: 'R$ 1234567,89' },
	currency: { code: 'BRL', symbol: 'R$' },
});
