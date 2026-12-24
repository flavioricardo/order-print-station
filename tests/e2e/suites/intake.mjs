const DAY = 86400;

export default async function ({ t, base, control, call }) {
	const now = () => Math.floor(Date.now() / 1000);
	const jobs = async (id) => (await call('Queue', 'visible', now())).filter((j) => j.order_id === id);
	const order = async (body) => (await control('order', body)).id;
	const status = (id, to) => control('status', { id, status: to });
	const settings = (changes, at = now() - 60) => call('Settings', 'update', changes, at);

	t.section('intake: settings');
	t.eq(await call('Settings', 'get'), { auto: false, statuses: ['processing'], email_alert: true, auto_since: 0, status_since: [] }, 'defaults');
	t.eq((await settings({ statuses: ['completed', 'on-hold'] })).statuses, ['on-hold'], 'only known statuses');
	t.eq((await settings({ statuses: [] })).statuses, ['on-hold'], 'never empty');
	t.eq((await settings({ statuses: ['processing'] })).auto, false, 'other settings stay');

	t.section('intake: off by default');
	let id = await order({ status: 'pending' });
	await status(id, 'processing');
	t.eq((await jobs(id)).length, 0, 'nothing is queued on a fresh install');

	t.section('intake: on');
	// A real product: WooCommerce only dates the payment of an order that has something to prepare.
	const items = [{ name: 'Cake', product: (await control('shop')).product }];
	const old = await order({ status: 'pending', age: 3600, items });
	const undated = await order({ status: 'pending', age: 3600 });
	const oldHold = await order({ status: 'pending', age: 3600, items });
	const ancient = await order({ status: 'pending', age: 31 * DAY, items });
	const paidBefore = await order({ status: 'processing', age: 3600, items });
	await control('paid', { id: paidBefore, age: 1800 });
	const handled = await order({ status: 'processing', age: 3600 });
	const undone = await order({ status: 'processing', age: 3600 });
	const missed = await order({ status: 'pending', age: 3600 });
	const held = await order({ status: 'on-hold', age: 3600 });
	const failed = await order({ status: 'failed', age: 3600 });
	const open = await order({ status: 'checkout-draft', age: 3600 });
	const manual = await order({ status: 'auto-draft', age: 3600 });
	const expired = await order({ status: 'cancelled', age: 3600 });
	const { hpos } = await control('dump');
	const typing = hpos ? null : (await control('post-draft')).id;
	const parked = await order({ status: 'on-hold', age: 3600, items });
	await control('paid', { id: parked, age: 1800 });
	const on = await settings({ auto: true });
	t.ok(on.auto_since > 0, 'records when it was turned on');
	t.eq((await settings({ auto: true }, now())).auto_since, on.auto_since, 'turning on twice keeps the first time');
	id = await order({ status: 'pending' });
	t.eq((await jobs(id)).length, 0, 'an unpaid order does not enter');
	await status(id, 'processing');
	t.eq((await jobs(id)).map((j) => [j.source, j.state]), [['auto', 'waiting']], 'enters when it reaches processing');
	await status(id, 'completed');
	await status(id, 'processing');
	t.eq((await jobs(id)).length, 1, 'coming back does not enter twice');
	id = await order({ status: 'processing' });
	t.eq((await jobs(id)).length, 1, 'an order created as processing enters');
	await status(old, 'processing');
	t.eq((await jobs(old)).length, 1, 'an order from before enters when it is paid');
	await status(undated, 'processing');
	t.eq((await jobs(undated)).length, 1, 'even when WooCommerce keeps no payment date');
	await status(paidBefore, 'completed');
	await status(paidBefore, 'processing');
	t.eq((await jobs(paidBefore)).length, 0, 'an order paid before stays out, even if it comes back');
	await status(ancient, 'processing');
	t.eq((await jobs(ancient)).length, 0, 'an order placed over 30 days ago stays out, even if paid now');
	for (const [one, name] of [[held, 'on hold'], [failed, 'failed'], [open, 'an open checkout'], [manual, 'being typed in wp-admin'], [expired, 'cancelled for taking too long'], ...(typing ? [[typing, 'a WordPress draft']] : [])]) {
		await status(one, 'processing');
		t.eq((await jobs(one)).length, 1, `so does one that was ${name}`);
	}
	await status(parked, 'processing');
	t.eq((await jobs(parked)).length, 0, 'an order already paid that was on hold stays out');
	for (const step of ['on-hold', 'pending', 'processing']) await status(handled, step);
	t.eq((await jobs(handled)).length, 0, 'an order handled before, with no payment date, stays out when it comes back');
	for (const step of ['completed', 'processing']) await status(undone, step);
	t.eq((await jobs(undone)).length, 0, 'also when it comes back from completed');
	const imported = [await order({ status: 'processing', age: 3600 }), await order({ status: 'processing', age: 3600, items })];
	await control('drop-table');
	await status(missed, 'processing');
	await call('Queue', 'install');
	// The database errors above were on purpose.
	await control('clear-log');
	await call('Intake', 'catch_up', now());
	t.eq((await jobs(missed)).length, 1, 'an order from before that failed to enter when paid is recovered');
	t.eq([(await jobs(paidBefore)).length, (await jobs(handled)).length], [0, 0], 'the sweep leaves the others from before alone');
	for (const one of imported) t.eq((await jobs(one)).length, 0, 'an old order imported as already paid stays out');
	const ref = await control('refund', { id });
	t.eq((await jobs(ref.id)).length, 0, 'a refund stays out');

	t.section('intake: on-hold');
	id = await order({ status: 'on-hold' });
	t.eq((await jobs(id)).length, 0, 'on-hold is out by default');
	await settings({ statuses: ['processing', 'on-hold'] });
	id = await order({ status: 'on-hold' });
	t.eq((await jobs(id)).length, 1, 'on-hold enters when chosen');
	await status(oldHold, 'on-hold');
	t.eq((await jobs(oldHold)).length, 0, 'an unpaid order from before stays out on hold');
	await status(oldHold, 'processing');
	t.eq((await jobs(oldHold)).length, 1, 'and enters when it is paid');
	await status(id, 'processing');
	t.eq((await jobs(id)).length, 1, 'and only once');

	t.section('intake: on-hold turned on later');
	await settings({ statuses: ['processing'] });
	const waiting = await order({ status: 'on-hold', age: 3600 });
	await call('Settings', 'update', { auto: false }, now());
	await call('Settings', 'update', { auto: true }, now() - DAY);
	await settings({ statuses: ['processing', 'on-hold'] });
	await call('Intake', 'catch_up', now());
	t.eq((await jobs(waiting)).length, 0, 'orders already on hold do not all come out');
	await status(waiting, 'processing');
	t.eq((await jobs(waiting)).length, 1, 'but print once paid');

	t.section('intake: manual first, and old orders');
	id = await order({ status: 'pending' });
	await call('Queue', 'enqueue', id, 'manual', now());
	await status(id, 'processing');
	t.eq((await jobs(id)).length, 1, 'an order printed by hand is not printed again');
	await call('Settings', 'update', { auto: false }, now());
	await call('Settings', 'update', { auto: true }, now() - 60 * DAY);
	id = await order({ status: 'processing', age: 31 * DAY });
	t.eq((await jobs(id)).length, 0, 'an order older than 30 days stays out');

	t.section('intake: checkout survives a broken queue');
	const { product } = await control('shop');
	await control('drop-table');
	const cart = await fetch(`${base}/wp-json/wc/store/v1/cart`);
	const headers = { 'Content-Type': 'application/json', Nonce: cart.headers.get('nonce'), 'Cart-Token': cart.headers.get('cart-token') };
	const added = await fetch(`${base}/wp-json/wc/store/v1/cart/add-item`, { method: 'POST', headers, body: JSON.stringify({ id: product, quantity: 1 }) });
	t.eq(added.status, 201, 'product goes to the cart');
	const address = { first_name: 'Bo', last_name: 'Li', address_1: '1 Main St', city: 'Austin', state: 'TX', postcode: '73301', country: 'US', email: 'buyer@example.com', phone: '5551234' };
	const bought = await fetch(`${base}/wp-json/wc/store/v1/checkout`, { method: 'POST', headers, body: JSON.stringify({ billing_address: address, payment_method: 'cod' }) });
	const receipt = await bought.json();
	t.eq([bought.status, receipt.payment_result?.payment_status], [200, 'success'], 'checkout completes');
	t.eq((await control('get-order', { id: receipt.order_id })).status, 'processing', 'the order is processing');
	t.ok((await control('wc-log')).log.includes(`${receipt.order_id}`), 'the failure is in the WooCommerce log');
	await call('Queue', 'install');
	// The database errors above were on purpose.
	await control('clear-log');
	t.ok((await call('Intake', 'catch_up', now())) >= 1, 'the sweep finds it');
	t.eq((await jobs(receipt.order_id)).length, 1, 'and queues it');
	t.eq(await call('Intake', 'catch_up', now()), 0, 'a second sweep adds nothing');
	t.eq((await jobs(old)).length, 1, 'orders paid since the switch are swept too');
	await settings({ auto: false });
	id = await order({ status: 'processing' });
	t.eq(await call('Intake', 'catch_up', now()), 0, 'the sweep respects the switch');
}
