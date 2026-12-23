// Decides what to print and when. Knows nothing about the page or the printer.
//
// The server owns the queue. This side claims one job, sends it, and insists on
// telling how it went before it touches the next one.
import { losesText } from './text.js';

const WAITING = ['waiting', 'retrying'];
const LOUD = ['failed', 'retrying', 'needs_tap'];

/** The site answered and said no. Nothing is wrong with the connection or the login. */
const isRefusal = (error) => error.status >= 400 && error.status < 500 && error.status !== 401 && error.status !== 403;

export function createController({ api, transport, stationId, deviceId, name }) {
	let started = false;
	let replaced = false;
	/** 'ok', 'offline' or 'logged_out'. */
	let link = 'ok';
	let jobs = [];
	let oldCount = 0;
	let printOld = false;
	let settings = null;
	let suggestImage = false;
	let lastError = '';
	/** Why the server refused what the person just asked for. */
	let refused = '';
	/** The claim being sent now: { id, token }. */
	let sending = null;
	/** A result the server has not confirmed yet. */
	let result = null;
	let polls = 0;
	const listeners = new Set();

	const needsConnection = () => started && !replaced && !transport?.connected;
	const state = {
		get phase() {
			if (link !== 'ok') return link;
			if (replaced) return 'replaced';
			return started ? 'running' : 'idle';
		},
		get jobs() { return jobs; },
		get oldCount() { return printOld ? 0 : oldCount; },
		get settings() { return settings; },
		get suggestImage() { return suggestImage; },
		get lastError() { return lastError; },
		get refused() { return refused; },
		get needsConnection() { return needsConnection(); },
		get alarm() {
			return started && !replaced && (link !== 'ok' || needsConnection() || this.oldCount > 0 || jobs.some((job) => LOUD.includes(job.state)));
		},
	};
	const changed = () => listeners.forEach((listener) => listener(state));

	// One thing at a time goes to the printer: orders and test prints share it.
	let turn = Promise.resolve();
	let busy = 0;
	function exclusive(fn) {
		busy++;
		const mine = turn.then(async () => {
			try {
				return await fn();
			} finally {
				busy--;
			}
		});
		turn = mine.catch(() => {});
		return mine;
	}

	function problem(error) {
		if (error.code === 'opstation_not_active') replaced = true;
		else link = error.status === 401 || error.status === 403 ? 'logged_out' : 'offline';
		changed();
	}

	async function refresh() {
		const poll = ++polls;
		const claim = sending ?? (result && { id: result.id, token: result.token });
		try {
			const answer = await api.poll({ station_id: stationId, ...(claim ? { sending: claim } : {}) });
			if (poll !== polls) return true;
			link = 'ok';
			({ jobs, settings } = answer);
			oldCount = answer.old_count;
			if (!oldCount) printOld = false;
			if (started && !answer.active) replaced = true;
			changed();
			return true;
		} catch (error) {
			if (poll === polls) problem(error);
			return false;
		}
	}

	/** Tells the server how the last ticket went. False while it does not know. */
	async function report() {
		if (!result) return true;
		const { id, ...outcome } = result;
		try {
			await api.finish(id, outcome);
			result = null;
			return true;
		} catch (error) {
			if (!isRefusal(error)) {
				problem(error);
				return false;
			}
			// The job is no longer ours. Its new owner reports it.
			result = null;
			return true;
		}
	}

	/** Claims a job and sends it. False when nothing was sent or it failed. */
	async function printNext(options = {}) {
		let claimed;
		try {
			claimed = await api.claim({ station_id: stationId, include_old: printOld, include_tap: !transport.needsTap, ...options });
		} catch (error) {
			problem(error);
			return false;
		}
		if (!claimed.job) return false;
		const { id } = claimed.job;
		const { token, ticket } = claimed;
		sending = { id, token };
		jobs = jobs.map((job) => (job.id === id ? { ...job, state: 'sending' } : job));
		changed();
		let ok = true;
		let code = '';
		try {
			await transport.print(ticket);
			if (transport.device.mode === 'text' && transport.method !== 'system' && losesText(ticket)) suggestImage = true;
		} catch (error) {
			ok = false;
			code = error.code || 'write_failed';
			lastError = code;
		}
		sending = null;
		result = { id, token, ok, error_code: code };
		const told = await report();
		if (told) await refresh();
		return ok && told;
	}

	const canPrint = () => started && !replaced && link === 'ok' && transport;

	async function cycle() {
		if (!(await report()) || !(await refresh()) || !canPrint()) return;
		const ready = transport.needsTap ? WAITING : [...WAITING, 'needs_tap'];
		const mayPrint = (job) => ready.includes(job.state) && (printOld || !job.old);
		if (transport.needsTap) {
			const waiting = jobs.filter(mayPrint);
			try {
				for (const job of waiting) await api.waitTap(job.id);
			} catch (error) {
				return problem(error);
			}
			if (waiting.length) await refresh();
			return;
		}
		while (canPrint()) {
			if (!transport.connected && !(await transport.reconnect())) return changed();
			// After a failure the next try waits for the next tick.
			if (!jobs.some(mayPrint) || !(await printNext())) return;
		}
	}

	/** Runs every 10 s and after anything that may have changed the queue. */
	const tick = () => (busy ? refresh() : exclusive(cycle));

	const act = (fn) => async (...args) => {
		refused = '';
		try {
			await fn(...args);
		} catch (error) {
			if (!isRefusal(error)) return problem(error);
			refused = error.message;
			changed();
		}
		await tick();
	};

	let unsubscribe = () => {};
	function setTransport(next) {
		unsubscribe();
		if (transport && transport !== next) transport.disconnect();
		transport = next;
		suggestImage = false;
		unsubscribe = next?.onChange((connected) => {
			changed();
			if (connected && started) tick();
		}) ?? (() => {});
		changed();
	}
	setTransport(transport);

	return {
		state,
		tick,
		setTransport,
		onChange(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		/** @returns {Promise<{ busy?: string }>} busy: the device that is printing now. */
		async start({ takeover = false } = {}) {
			try {
				await api.start({ station_id: stationId, device_id: deviceId, name, takeover });
			} catch (error) {
				if (error.code === 'opstation_busy') return { busy: error.data?.name ?? '' };
				problem(error);
				return {};
			}
			started = true;
			replaced = false;
			link = 'ok';
			changed();
			await tick();
			return {};
		},
		/** Prints a job that waits for a touch. Must run inside that touch. */
		tap: (jobId) => exclusive(async () => {
			if (!(await report())) return;
			if (!transport.connected && !(await transport.reconnect())) return changed();
			await printNext({ job_id: jobId, include_tap: true });
		}),
		decideOld: act(async (choice) => {
			if (choice === 'print') printOld = true;
			else await api.dismissOld();
		}),
		retry: act((jobId) => api.retry(jobId)),
		dismiss: act((jobId) => api.dismiss(jobId)),
		print: act((orderId) => api.print(orderId)),
		saveSettings: act((changes) => api.settings(changes)),
		/** Uses the printer between orders, as the test print does. */
		runExclusive: (fn) => exclusive(fn).finally(() => {
			tick();
		}),
		/** Resolves when nothing is being printed. */
		idle: () => turn,
	};
}
