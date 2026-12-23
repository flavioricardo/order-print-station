const T = 1_800_000_000;
const DAY = 86400;

export default async function ({ t, control, call }) {
	const q = (method, ...args) => call('Queue', method, ...args);

	t.section('queue: entering');
	const a = await q('enqueue', 10, 'auto', T);
	t.eq([a.state, a.attempts], ['waiting', 0], 'enters waiting');
	t.eq(await q('enqueue', 10, 'auto', T), null, 'automatic enters once');
	t.eq((await q('enqueue', 10, 'manual', T)).id, a.id, 'Print on an active job returns the same job');
	t.eq([await q('has_job', 10), await q('has_job', 99)], [true, false], 'has_job');
	t.eq(await q('oldest_waiting'), T, 'oldest_waiting');

	t.section('queue: claiming');
	const c = await q('claim', 's1', T);
	t.eq([c.id, c.state, c.attempts], [a.id, 'sending', 1], 'claims');
	t.eq(await q('claim', 's2', T), null, 'a second device cannot claim the same job');
	t.eq(await q('finish', c.id, 'wrong-token', true, '', T), null, 'a wrong token does not finish');
	t.eq(await q('oldest_waiting'), null, 'a claimed job is not waiting');
	t.eq('token' in (await q('visible', T))[0], false, 'the token is only given to whoever claimed');

	t.section('queue: expiry and late results');
	t.eq(await q('expire', T + 59), 0, 'does not expire before 60 s');
	t.eq(await q('renew', c.id, c.token, T + 50), true, 'renews');
	t.eq(await q('renew', c.id, 'wrong-token', T + 50), false, 'a wrong token does not renew');
	t.eq(await q('expire', T + 61), 0, 'renewed claim is alive at 61 s');
	t.eq(await q('expire', T + 111), 1, 'expires 60 s after the renewal');
	t.eq((await q('visible', T + 111))[0].state, 'retrying', 'an expired claim goes back to the queue');
	t.eq(await q('finish', c.id, c.token, true, '', T + 112), 'sent', 'a late result counts if nobody claimed again');
	t.eq((await q('visible', T + 112))[0].sent_at, T + 112, 'records when it was sent');
	t.eq(await q('finish', c.id, c.token, true, '', T + 113), 'sent', 'repeating the same result is harmless');

	t.section('queue: second copy');
	const again = await q('enqueue', 10, 'manual', T + 200);
	t.eq([again.source, again.state], ['reprint', 'waiting'], 'after being sent it is a reprint');

	t.section('queue: three attempts');
	await control('reset');
	await q('enqueue', 11, 'auto', T);
	for (const want of ['retrying', 'retrying', 'failed']) {
		const j = await q('claim', 's1', T);
		t.eq(await q('finish', j.id, j.token, false, 'write_failed', T), want, `attempt ends ${want}`);
	}
	t.eq(await q('claim', 's1', T), null, 'a failed job is not claimed');
	const f = (await q('visible', T))[0];
	t.eq([f.maybe_printed, f.error_code], [1, 'write_failed'], 'marks a possible duplicate and keeps the error');
	t.eq(await q('retry', f.id, T), true, 'Try again returns to the queue');
	t.eq((await q('claim', 's1', T)).maybe_printed, 1, 'the mark stays');
	await q('expire', T + 60);
	t.eq((await q('visible', T + 60))[0].state, 'retrying', 'Try again gives three new attempts');
	await control('reset');
	const g = await q('enqueue', 11, 'manual', T);
	for (let i = 0; i < 3; i++) {
		const j = await q('claim', 's1', T);
		await q('finish', j.id, j.token, false, 'write_failed', T);
	}
	const h = await q('enqueue', 11, 'manual', T);
	t.eq([h.id, h.state], [g.id, 'waiting'], 'Print on a failed job tries it again');

	t.section('queue: old jobs and taps');
	await control('reset');
	const old = await q('enqueue', 12, 'auto', T - 1801);
	const fresh = await q('enqueue', 13, 'auto', T);
	t.eq(await q('count_old', T), 1, 'more than 30 min is old');
	t.eq((await q('claim', 's1', T)).id, fresh.id, 'a new job goes ahead of an unconfirmed old one');
	t.eq(await q('claim', 's1', T), null, 'an old job needs confirmation');
	t.eq((await q('claim', 's1', T, { include_old: true })).id, old.id, 'an old job goes with confirmation');
	await control('reset');
	await q('enqueue', 12, 'auto', T - 1801);
	t.eq(await q('dismiss_old', T), 1, 'old jobs can be skipped');
	t.eq((await q('visible', T))[0].state, 'dismissed', 'a skipped job says so');
	await control('reset');
	const w = await q('enqueue', 14, 'auto', T);
	t.eq(await q('wait_tap', w.id, T), true, 'waits for a tap');
	t.eq(await q('expire', T + 1000), 0, 'waiting for a tap never expires');
	t.eq(await q('claim', 's1', T), null, 'waiting for a tap does not print by itself');
	t.eq((await q('claim', 's1', T, { job_id: w.id, include_tap: true })).id, w.id, 'prints with the tap');
	t.eq(await q('dismiss', w.id, 'x', T), false, 'a job being sent cannot be skipped');

	t.section('queue: the duplicate mark');
	for (const [error, mark] of [['tap_expired', 0], ['not_connected', 0], ['ticket_error', 0], ['timeout', 1], ['write_failed', 1]]) {
		await control('reset');
		await q('enqueue', 15, 'auto', T);
		const j = await q('claim', 's1', T);
		await q('finish', j.id, j.token, false, error, T);
		t.eq((await q('visible', T))[0].maybe_printed, mark, `${error}: ${mark ? 'may be on paper' : 'nothing reached the printer'}`);
	}
	const risky = (await q('visible', T))[0];
	const tapless = await q('claim', 's1', T);
	await q('finish', tapless.id, tapless.token, false, 'not_connected', T);
	t.eq((await q('visible', T))[0].maybe_printed, 1, 'a mark is never taken back');
	await q('dismiss', risky.id, 'skipped', T);
	const anew = await q('enqueue', 15, 'manual', T);
	t.eq([anew.source, anew.maybe_printed], ['manual', 1], 'skipping a doubtful job and printing by hand keeps the mark');

	t.section('queue: an order cancelled by mistake');
	await control('reset');
	const lost = await q('enqueue', 16, 'auto', T);
	await q('dismiss', lost.id, 'order_cancelled', T);
	t.eq(await q('without_job', [16]), [16], 'the sweep sees it again');
	const back = await q('enqueue', 16, 'auto', T + 5);
	t.eq([back?.id, back?.state, back?.created_at], [lost.id, 'waiting', T + 5], 'comes back when the order does');
	t.eq(await q('enqueue', 16, 'auto', T + 6), null, 'once');
	await q('dismiss', lost.id, 'skipped', T);
	t.eq(await q('enqueue', 16, 'auto', T + 7), null, 'what someone skipped stays skipped');

	t.section('queue: order');
	await control('reset');
	const first = await q('enqueue', 21, 'auto', T);
	await q('enqueue', 22, 'auto', T);
	t.eq((await q('claim', 's1', T)).id, first.id, 'oldest first');

	t.section('queue: race');
	for (let round = 0; round < 3; round++) {
		await control('reset');
		await q('enqueue', 30, 'auto', T);
		const won = (await Promise.all(Array.from({ length: 10 }, (_, i) => q('claim', `s${i}`, T)))).filter(Boolean);
		t.eq(won.length, 1, 'ten devices at once: exactly one claim');
	}

	t.section('queue: cleanup');
	await control('reset');
	const done = async (order, when) => {
		await q('enqueue', order, 'auto', when);
		const j = await q('claim', 's1', when);
		await q('finish', j.id, j.token, true, '', when);
	};
	await done(40, T - 31 * DAY);
	await done(41, T - 29 * DAY);
	const skip = await q('enqueue', 42, 'auto', T - 31 * DAY);
	await q('dismiss', skip.id, 'skipped', T - 31 * DAY);
	await q('enqueue', 43, 'auto', T - 31 * DAY);
	t.eq(await q('cleanup', T), 2, 'deletes finished jobs older than 30 days');
	t.eq([await q('has_job', 40), await q('has_job', 41), await q('has_job', 42), await q('has_job', 43)], [false, true, false, true], 'keeps recent and unfinished jobs');
	t.eq((await q('visible', T)).map((j) => j.order_id), [43], 'visible: unfinished, plus finished in the last 24 h');
}
