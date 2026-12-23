// The page. Every text goes in through textContent.
import { alphabet, nextStep, report } from './diagnose.js';

const COLUMNS = [48, 42, 40, 32, 30, 28, 24];
const SPEEDS = [9600, 19200, 38400, 57600, 115200];

/** h( 'button', { class: 'button', onclick }, 'Text', node ) */
export function h(tag, props = {}, ...children) {
	const node = document.createElement(tag);
	for (const [key, value] of Object.entries(props)) {
		if (value === undefined || value === false) continue;
		if (key in node && key !== 'list') node[key] = value;
		else if (key === 'class') node.className = value;
		else node.setAttribute(key, value === true ? '' : value);
	}
	node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
	return node;
}

/** Rebuilds an area only when what it shows changed, and gives the focus back. */
function area(node) {
	let shown;
	return (signature, build) => {
		const now = JSON.stringify(signature);
		if (now === shown) return;
		shown = now;
		const key = node.contains(document.activeElement) ? document.activeElement.dataset.key : null;
		node.replaceChildren(...[build()].flat().filter(Boolean));
		if (key) (node.querySelector(`[data-key="${key}"]`) ?? node.querySelector('[tabindex="-1"], button, a, input, select'))?.focus();
	};
}

export function createUi({ root, config, controller, methods, env, getDevice, getTransport, setDevice, unlock }) {
	const { state } = controller;
	/** A text of the page, with %s, or %1$s and %2$s, filled in. */
	const s = (key, ...args) => (config.strings[key] ?? key).replace(/%(?:(\d)\$)?s/g, (_, n) => args[(n ?? 1) - 1]);

	const local = {
		busyName: null, message: '', panel: !getDevice().method, starting: false,
		/** null, 'printing', 'ask' or the answer given about the last test print. */
		test: null, testError: '', copied: null,
	};
	const button = (key, label, onclick, { primary = false, ...props } = {}) => {
		const node = h('button', { type: 'button', class: primary ? 'button button-primary' : 'button', onclick, ...props }, label);
		node.dataset.key = key;
		return node;
	};

	const nodes = {
		header: h('div', { class: 'opstation-header' }),
		alerts: h('div', { class: 'opstation-alerts', role: 'alert' }),
		test: h('div', { class: 'opstation-test', role: 'status' }),
		auto: h('div', { class: 'opstation-auto' }),
		jobs: h('div', { class: 'opstation-jobs' }),
		panel: h('div', { class: 'opstation-panel' }),
		live: h('div', { class: 'screen-reader-text', 'aria-live': 'polite' }),
	};
	root.classList.add('opstation');
	root.replaceChildren(nodes.header, nodes.live, nodes.alerts, nodes.test, nodes.auto, nodes.jobs, nodes.panel);
	const areas = Object.fromEntries(['header', 'alerts', 'test', 'auto', 'jobs', 'panel'].map((name) => [name, area(nodes[name])]));

	const say = (message) => {
		local.message = message;
		render();
	};

	/** Asks for the printer. True when it is connected. */
	async function connect(options) {
		const transport = getTransport();
		if (!transport) return false;
		if (transport.connected) return true;
		try {
			if (transport.method === 'serial' && !options && (await transport.reconnect())) return true;
			await transport.connect(options);
			say('');
			return true;
		} catch (error) {
			say(s(`error_${error.code}`));
			return false;
		}
	}

	async function start(takeover = false) {
		unlock();
		if (local.starting) return;
		local.starting = true;
		render();
		if (await connect()) {
			const { busy } = await controller.start({ takeover });
			local.busyName = busy ?? null;
		}
		local.starting = false;
		render();
	}

	const context = () => ({ device: getDevice(), env, lastError: local.testError || state.lastError });

	/** Goes straight to the printer: a test is not an order and skips the queue. */
	async function testPrint() {
		if (local.test === 'printing') return;
		unlock();
		if (!(await connect())) return;
		Object.assign(local, { test: 'printing', testError: '', copied: null });
		render();
		const ticket = { ...config.sample, alphabet: alphabet(config.locale) };
		try {
			await controller.runExclusive(() => getTransport().print(ticket));
		} catch (error) {
			local.testError = error.code ?? 'write_failed';
		}
		local.test = local.testError ? 'nothing' : 'ask';
		render();
	}

	async function copyReport() {
		const text = report({ ...context(), printer: getTransport()?.name, versions: config.versions });
		try {
			await navigator.clipboard.writeText(text);
			local.copied = '';
		} catch {
			// No permission or no HTTPS: show it to be copied by hand.
			local.copied = text;
		}
		render();
	}

	function renderTest() {
		const { test, copied } = local;
		areas.test([test, copied, getDevice(), local.testError], () => {
			if (!test) return [];
			const answer = (value) => () => {
				local.test = value;
				render();
			};
			const close = button('test-close', s('close'), answer(null));
			if (test === 'printing') return h('p', {}, s('test_printing'));
			if (test === 'ask') {
				return h('div', { class: 'opstation-box' }, h('p', {}, h('strong', {}, s('test_question'))), h('p', { class: 'opstation-actions' },
					['ok', 'wrapped', 'wrong_letters', 'nothing'].map((value) => button(`answer-${value}`, s(`answer_${value}`), answer(value)))));
			}
			const { change, advice } = nextStep(test, context());
			const label = change?.columns ? s('use_columns', change.columns) : s('use_image');
			return h('div', { class: 'opstation-box' },
				advice.length > 1 ? h('ul', {}, advice.map((key) => h('li', {}, s(key)))) : h('p', {}, s(advice[0])),
				h('p', { class: 'opstation-actions' },
					change && button('apply', label, () => {
						update(change);
						testPrint();
					}, { primary: true }),
					test === 'not_listed' && button('choose-all', s('show_all'), () => connect({ all: true }), { primary: true }),
					test !== 'ok' && test !== 'not_listed' && !change && button('test-again', s('test_again'), testPrint),
					test !== 'ok' && button('copy', copied === '' ? s('copied') : s('copy'), copyReport),
					close),
				copied && h('textarea', { readOnly: true, rows: 12, value: copied, 'aria-label': s('copy') }));
		});
	}

	function status() {
		if (state.phase === 'logged_out') return ['bad', s('status_logged_out')];
		if (state.phase === 'offline') return ['bad', s('status_offline')];
		if (state.phase === 'replaced') return ['off', s('status_replaced')];
		if (state.phase === 'idle') return ['off', s('status_stopped')];
		if (state.needsConnection) return ['bad', s('status_no_printer')];
		return ['good', getTransport().name ? s('status_connected_to', getTransport().name) : s('status_connected')];
	}

	/** What one render has to tell screen readers. */
	let news = [];
	let toldStatus;
	function renderHeader() {
		const [tone, text] = status();
		if (toldStatus && toldStatus !== text) news.push(text);
		toldStatus = text;
		const transport = getTransport();
		const canStart = ['idle', 'offline', 'logged_out'].includes(state.phase) && !local.busyName;
		const running = state.phase === 'running';
		areas.header([tone, text, canStart, running, local.panel, local.starting, Boolean(transport), local.test === 'printing'], () => [
			h('div', { class: 'opstation-now' },
				h('p', { class: `opstation-status is-${tone}`, tabIndex: -1 }, text),
				tone === 'good' && h('p', { class: 'opstation-hint' }, s('keep_open'))),
			h('div', { class: 'opstation-actions' },
				canStart && transport && state.phase === 'idle' && button('start', local.starting ? s('starting') : s('start'), () => start(), { primary: true, disabled: local.starting }),
				transport && button('test', s('test'), testPrint, { disabled: local.test === 'printing' }),
				button('panel', s('printer'), () => {
					local.panel = !local.panel;
					render();
					if (local.panel) nodes.panel.scrollIntoView();
				}, { 'aria-expanded': String(local.panel) })),
		]);
	}

	function renderAlerts() {
		const list = [];
		const add = (tone, text, ...actions) => list.push({ tone, text, actions });
		if (local.message) add('error', local.message);
		if (state.refused) add('error', state.refused);
		if (state.phase === 'idle' && local.busyName === null) add('info', s(getTransport() ? 'next_steps' : 'first_steps'));
		if (state.phase === 'running' && state.settings && !state.settings.auto) add('warning', s('alert_auto_off'), ['turn-on', s('turn_on'), () => controller.saveSettings({ auto: true })]);
		if (local.busyName !== null) add('warning', s('busy', local.busyName), ['takeover', s('take_over'), () => start(true)]);
		if (state.phase === 'logged_out') add('error', s('alert_logged_out'), ['login', s('log_in'), () => window.open(config.urls.login, '_blank')]);
		if (state.phase === 'offline') add('error', s('alert_offline'));
		if (state.phase === 'replaced') add('warning', s('alert_replaced'), ['takeover', s('take_over'), () => start(true)]);
		if (state.phase === 'running' && state.needsConnection) add('error', s('alert_no_printer'), ['connect', s('connect'), () => connect()]);
		if (state.phase === 'running' && state.oldCount) {
			add('warning', s(state.oldCount === 1 ? 'alert_old_one' : 'alert_old', state.oldCount), ['print-old', s('print_all'), () => controller.decideOld('print')], ['skip-old', s('skip'), () => controller.decideOld('skip')]);
		}
		if (state.suggestImage) add('warning', s('alert_letters'), ['use-image', s('use_image'), () => update({ mode: 'image' })]);
		areas.alerts(list.map(({ tone, text }) => [tone, text]), () => list.map(({ tone, text, actions }) =>
			h('div', { class: `notice notice-${tone} inline` }, h('p', {}, text), actions.length > 0 && h('p', { class: 'opstation-actions' }, actions.map(([key, label, run]) => button(key, label, run))))));
	}

	/** Saves a shop setting. If the site did not take it, the box goes back to what the shop has. */
	async function save(input, changes, current) {
		await controller.saveSettings(changes);
		input.checked = current();
	}

	function renderAuto() {
		const { settings } = state;
		areas.auto([settings?.auto], () => {
			if (!settings) return [];
			const input = h('input', { type: 'checkbox', checked: settings.auto, onchange: () => save(input, { auto: input.checked }, () => state.settings.auto) });
			input.dataset.key = 'auto';
			return h('label', {}, input, ' ', s('auto'));
		});
	}

	function jobActions(job) {
		const running = state.phase === 'running';
		const name = `#${job.order_number}`;
		const act = (key, label, run, primary) => button(`${key}-${job.id}`, label, run, { primary, disabled: !running, 'aria-label': `${label} ${name}` });
		return {
			needs_tap: () => [act('tap', s('print'), () => controller.tap(job.id), true), act('skip', s('skip'), () => controller.dismiss(job.id))],
			failed: () => [act('retry', s('try_again'), () => controller.retry(job.id), true), act('skip', s('skip'), () => controller.dismiss(job.id))],
			waiting: () => [act('skip', s('skip'), () => controller.dismiss(job.id))],
			retrying: () => [act('skip', s('skip'), () => controller.dismiss(job.id))],
			sent: () => [act('reprint', s('reprint'), () => controller.print(job.order_id))],
			dismissed: () => (job.error_code === 'order_missing' ? [] : [act('reprint', s('print'), () => controller.print(job.order_id))]),
		}[job.state]?.() ?? [];
	}

	const jobText = (job) => {
		const reason = job.state === 'dismissed' ? { order_cancelled: s('reason_cancelled'), order_missing: s('reason_missing') }[job.error_code] : '';
		return s(`state_${job.state}`) + (reason ? ` (${reason})` : '');
	};

	const told = new Map();
	function announce() {
		news.push(...state.jobs.filter((job) => told.has(job.id) && told.get(job.id) !== job.state).map((job) => s('order_is', job.order_number, jobText(job))));
		state.jobs.forEach((job) => told.set(job.id, job.state));
	}

	function renderJobs() {
		announce();
		const waiting = state.phase === 'running' && state.settings?.auto;
		areas.jobs([state.phase === 'running', waiting, Boolean(getTransport()), state.jobs.map((job) => [job.id, job.state, job.error_code, job.order_number])], () => {
			if (!state.jobs.length) return getTransport() ? h('p', { class: 'opstation-empty' }, s(waiting ? 'waiting_orders' : 'no_jobs')) : [];
			// What needs a person comes first, or newer orders would push it off the screen.
			const urgent = (job) => ['failed', 'needs_tap'].includes(job.state);
			return h('ul', {}, [...state.jobs.filter(urgent), ...state.jobs.filter((job) => !urgent(job))].map((job) => {
				const number = job.edit_url ? h('a', { href: job.edit_url, target: '_blank', rel: 'noopener' }, `#${job.order_number}`) : `#${job.order_number}`;
				return h('li', { class: `opstation-job is-${job.state}` },
					h('strong', { class: 'opstation-number' }, number),
					h('span', { class: 'opstation-when' }, [job.order_time, job.service_label].filter(Boolean).join(' · ')),
					h('span', { class: 'opstation-state' }, jobText(job)),
					h('span', { class: 'opstation-actions' }, jobActions(job)));
			}));
		});
	}

	function update(changes) {
		setDevice(changes);
		local.test = null;
		local.message = '';
		render();
	}

	function select(key, label, value, options, onchange) {
		const input = h('select', { onchange: () => onchange(input.value) }, options.map(([id, text]) => h('option', { value: String(id), selected: id === value }, text)));
		input.dataset.key = key;
		return h('label', { class: 'opstation-field' }, h('span', {}, label), input);
	}

	function check(key, label, checked, onchange) {
		const input = h('input', { type: 'checkbox', checked, onchange: () => onchange(input.checked, input) });
		input.dataset.key = key;
		return h('label', { class: 'opstation-field' }, input, ' ', label);
	}

	function renderPanel() {
		const device = getDevice();
		const { settings } = state;
		const connected = Boolean(getTransport()?.connected);
		areas.panel([local.panel, device, settings, connected], () => {
			if (!local.panel) return [];
			const { method, paper, columns, mode, baud, silentSystem } = device;
			const radios = methods.map((id) => {
				const input = h('input', { type: 'radio', name: 'opstation-method', value: id, checked: id === method, onchange: () => update({ method: id }) });
				input.dataset.key = `method-${id}`;
				return h('label', { class: 'opstation-method' }, input, h('span', {}, h('strong', {}, s(`method_${id}`)), ' ', id !== 'system' && h('em', {}, s('experimental')), h('br'), s(`method_${id}_help`)));
			});
			return [
				h('fieldset', {}, h('legend', {}, s('how_to_print')), radios, h('p', { class: 'opstation-hint' }, s('experimental_help')), !env.isSecureContext && h('p', {}, s('needs_https'))),
				method && h('fieldset', {}, h('legend', {}, s('this_device')),
					select('paper', s('paper'), paper, [[58, '58 mm'], [80, '80 mm']], (v) => update(v === '80' ? { paper: 80, columns: 48 } : { paper: 58, columns: 32 })),
					method !== 'system' && select('mode', s('mode'), mode, [['text', s('mode_text')], ['image', s('mode_image')]], (v) => update({ mode: v })),
					method !== 'system' && mode === 'text' && select('columns', s('columns'), columns, COLUMNS.map((n) => [n, String(n)]), (v) => update({ columns: Number(v) })),
					method === 'serial' && select('baud', s('speed'), baud, SPEEDS.map((n) => [n, String(n)]), (v) => update({ baud: Number(v) })),
					method === 'system' && check('silent', s('silent'), silentSystem, (v) => update({ silentSystem: v })),
					['bluetooth', 'serial'].includes(method) && !connected && h('p', { class: 'opstation-actions' },
						button('choose', s('choose_printer'), () => connect()),
						method === 'bluetooth' && button('not-listed', s('not_listed'), () => {
							local.test = 'not_listed';
							render();
						})),
					['bluetooth', 'serial'].includes(method) && connected && h('p', { class: 'opstation-actions' },
						button('change', s('change_printer'), async () => {
							await getTransport().disconnect();
							connect();
						}),
						button('disconnect', s('disconnect'), () => getTransport().disconnect().then(render)))),
				settings && h('fieldset', {}, h('legend', {}, s('whole_shop')),
					check('on-hold', s('print_on_hold'), settings.statuses.includes('on-hold'), (v, input) => save(input, { statuses: v ? ['processing', 'on-hold'] : ['processing'] }, () => state.settings.statuses.includes('on-hold'))),
					check('email', s('email_alert'), settings.email_alert, (v, input) => save(input, { email_alert: v }, () => state.settings.email_alert))),
			];
		});
	}

	let toldFeedback = '';
	function render() {
		news = [];
		renderHeader();
		renderAlerts();
		renderTest();
		renderAuto();
		renderPanel();
		renderJobs();
		if (news.length) nodes.live.textContent = news.join('. ');
		// Settings come first until the station starts, then the queue does.
		const [first, second] = state.phase === 'idle' ? [nodes.panel, nodes.jobs] : [nodes.jobs, nodes.panel];
		if (first.nextSibling !== second) root.append(state.phase === 'idle' ? nodes.jobs : nodes.panel);
		// The settings may be far below the place that answers their buttons.
		const feedback = JSON.stringify([local.message, state.refused, local.test]);
		if (feedback !== toldFeedback && local.panel && (local.message || state.refused || local.test)) {
			(local.test && !local.message && !state.refused ? nodes.test : nodes.alerts).scrollIntoView({ block: 'nearest' });
		}
		toldFeedback = feedback;
	}
	controller.onChange(render);
	render();
}
