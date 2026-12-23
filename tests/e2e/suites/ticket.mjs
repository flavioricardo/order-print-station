export default async function ({ t, control, call }) {
	const make = async (body) => {
		const { id } = await control('order', body);
		return { id, ticket: await call('Ticket', 'build', { __order: id }) };
	};
	const { product } = await control('shop');

	t.section('ticket: full order');
	const { id, ticket } = await make({
		status: 'processing',
		items: [
			{ name: 'Pizza <b>Margherita</b>', qty: 2, total: 40, tax: 4, product, meta: { Size: 'Large', 'Extra cheese': '+ R$ 5', _hidden: 'secret' } },
			{ name: 'Soda', qty: 1, total: 6 },
		],
		shipping_method: 'flat_rate',
		fee: 2,
		payment: 'Cash on delivery',
		note: 'No onions\nRing twice <3',
		ship_to: { first_name: 'Bia', last_name: 'Lima', address_1: 'Rua Nova, 5', city: 'Santos', state: 'SP', postcode: '11000-000', country: 'BR' },
	});
	t.eq([ticket.shop, ticket.number], ['E2E Shop', String(id)], 'shop and number');
	t.eq(ticket.items.map((i) => [i.qty, i.name]), [[2, 'Pizza Margherita'], [1, 'Soda']], 'items in order');
	t.eq(ticket.items[0].details, ['Size: Large', 'Extra cheese: + R$ 5'], 'options, without hidden meta');
	t.eq(ticket.items.map((i) => i.total), ['$40.00', '$6.00'], 'line totals');
	const wc = await control('wc-totals', { id });
	const { payment_method: pay, order_total: total, ...rest } = wc;
	t.eq(ticket.totals.map((r) => [r.label, r.value]), Object.values(rest), 'totals are what WooCommerce shows');
	t.ok(ticket.totals.some((r) => r.label === 'Packaging'), 'fees included');
	t.eq([ticket.total.label, ticket.total.value], total, 'total');
	t.eq([ticket.payment.label, ticket.payment.value], pay, 'payment');
	t.eq([ticket.service, ticket.service_label], ['delivery', 'DELIVERY'], 'delivery');
	t.eq(ticket.customer.map((r) => r.label), ['Customer', 'Phone', 'Address'], 'customer lines');
	t.eq(ticket.customer[0].value, 'Bia Lima', 'the person receiving');
	t.eq(ticket.customer[1].value, '11 99999-0000', 'phone falls back to billing');
	t.ok(ticket.customer[2].value.startsWith('Rua Nova, 5'), 'delivery address');
	t.ok(!ticket.customer[2].value.includes('Bia'), 'address does not repeat the name');
	t.eq(ticket.note.value, 'No onions\nRing twice <3', 'note as typed');
	t.eq([ticket.marks, ticket.sample, ticket.currency], [[], false, { code: 'USD', symbol: '$' }], 'marks, sample, currency');
	const local = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', minute: '2-digit' });
	const near = [0, 60_000, 120_000].map((ago) => local.format(new Date(Date.now() - ago)).replace(/\s/g, ' ').toLowerCase());
	t.ok(near.some((time) => ticket.datetime.includes(time)), `time in the shop's timezone (${ticket.datetime})`);

	t.section('ticket: variants');
	await control('delete-post', { id: product });
	t.eq((await call('Ticket', 'build', { __order: id })).items[0].name, 'Pizza Margherita', 'a deleted product keeps its name');
	const billing = await make({ shipping_method: 'flat_rate' });
	t.ok(billing.ticket.customer.at(-1).value.startsWith('Rua das Flores, 10'), 'no delivery address: billing address');
	for (const method of ['local_pickup', 'pickup_location']) {
		const pickup = (await make({ shipping_method: method })).ticket;
		t.eq([pickup.service, pickup.service_label], ['pickup', 'PICKUP'], method);
		t.eq(pickup.customer.map((r) => r.label), ['Customer', 'Phone'], `${method} needs no address`);
	}
	const part = await make({ status: 'processing', items: [{ name: 'Soda', qty: 1, total: 51 }] });
	await control('refund', { id: part.id, amount: 10 });
	t.eq((await call('Ticket', 'build', { __order: part.id })).total.value, '$41.00', 'after a partial refund, only the amount due');
	const bare = (await make({})).ticket;
	t.eq([bare.service, bare.service_label, bare.note, bare.payment], [null, '', null, null], 'no shipping, note or payment');
	t.eq((await make({ currency: 'EUR' })).ticket.items[0].total, '€10.00', 'currency of the order');
	await control('option', { e2e_ticket_filter: 1 });
	const filtered = await make({});
	t.eq(filtered.ticket.customer.at(-1), { label: 'Tax ID', value: `for ${filtered.id}` }, 'other plugins can add lines');
	const sample = await call('Ticket', 'sample');
	t.eq([sample.sample, Object.keys(sample).sort()], [true, Object.keys(ticket).sort()], 'the sample has the same shape');
}
