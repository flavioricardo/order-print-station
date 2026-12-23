import test from 'node:test';
import assert from 'node:assert/strict';
import { alphabet, nextStep, report } from '../../order-print-station/src/diagnose.js';
import { ticketToLines } from '../../order-print-station/src/escpos.js';
import { DEFAULT_DEVICE } from '../../order-print-station/src/device.js';
import { ticket } from './fixtures.mjs';

const ANDROID = 'Mozilla/5.0 (Linux; Android 16) Chrome/143';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0) Chrome/143';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)';
const ctx = ({ secure = true, android = false, windows = false, iphone = false, lastError = '', ...device } = {}) => ({
	device: { ...DEFAULT_DEVICE, method: 'bluetooth', ...device },
	env: { isSecureContext: secure, userAgent: android ? ANDROID : iphone ? IPHONE : WINDOWS, bluetooth: iphone ? undefined : {}, serial: windows ? {} : undefined },
	lastError,
});

test('broken lines: fewer letters, step by step', () => {
	const steps = [48, 42, 40, 32, 30, 28, 24];
	steps.slice(0, -1).forEach((columns, i) => assert.deepEqual(nextStep('wrapped', ctx({ columns })).change, { columns: steps[i + 1] }));
	assert.equal(nextStep('wrapped', ctx({ columns: 24 })).change, undefined);
	assert.ok(nextStep('wrapped', ctx({ columns: 24 })).advice.length);
	assert.equal(nextStep('wrapped', ctx({ mode: 'image' })).change, undefined);
	assert.ok(nextStep('wrapped', ctx({ mode: 'image' })).advice.includes('check_width'));
});

test('wrong letters: image mode', () => {
	assert.deepEqual(nextStep('wrong_letters', ctx({ mode: 'text' })).change, { mode: 'image' });
	const image = nextStep('wrong_letters', ctx({ mode: 'image' }));
	assert.equal(image.change, undefined);
	assert.ok(image.advice.length);
});

test('nothing came out: the most likely causes for this way of printing', () => {
	assert.ok(nextStep('nothing', ctx({ secure: false })).advice.includes('needs_https'));
	assert.ok(!nextStep('nothing', ctx()).advice.includes('needs_https'));
	for (const method of ['bluetooth', 'serial', 'rawbt', 'system']) {
		const { advice } = nextStep('nothing', ctx({ method }));
		assert.ok(advice.includes('check_paper'));
		assert.equal(advice.at(-1), 'try_other');
	}
	assert.ok(nextStep('nothing', ctx({ method: 'serial' })).advice.includes('check_speed'));
	assert.ok(nextStep('nothing', ctx({ method: 'rawbt' })).advice.includes('check_rawbt'));
	assert.ok(nextStep('nothing', ctx({ lastError: 'timeout' })).advice.includes('error_timeout'));
});

test('not listed: why, and what else to try on this device', () => {
	assert.deepEqual(nextStep('not_listed', ctx({ android: true })).advice, ['ble_vs_classic', 'show_all_devices', 'try_rawbt']);
	assert.deepEqual(nextStep('not_listed', ctx({ windows: true })).advice, ['ble_vs_classic', 'show_all_devices', 'try_serial', 'try_system']);
});

test('all good', () => {
	assert.deepEqual(nextStep('ok', ctx()), { advice: ['test_ok'] });
});

test('the ruler is as wide as the setting', () => {
	for (const columns of [24, 30, 32, 48]) {
		const ruler = ticketToLines(ticket({ sample: true }), { columns }).find((l) => /^1234567890/.test(l));
		assert.equal(ruler, '1234567890'.repeat(5).slice(0, columns));
	}
	assert.ok(!ticketToLines(ticket(), { columns: 32 }).some((l) => /^1234567890/.test(l)));
});

test('the alphabet follows the language of the shop', () => {
	assert.match(alphabet('pt-BR'), /ç/);
	assert.match(alphabet('ru-RU'), /Ж/);
	assert.match(alphabet('el'), /Ω/);
	assert.match(alphabet('ar'), /ب/);
	assert.match(alphabet('he-IL'), /א/);
	assert.match(alphabet('ja'), /あ/);
	assert.match(alphabet('zh-TW'), /繁|體/);
	assert.match(alphabet('ko-KR'), /가/);
	assert.match(alphabet('th'), /ก/);
	assert.match(alphabet('hi-IN'), /अ/);
	assert.match(alphabet('not a locale'), /ç/);
});

test('the report helps support and gives nobody away', () => {
	const text = report({ ...ctx({ lastError: 'timeout', paper: 80, columns: 42, deviceId: 'secret-device' }), printer: 'MPT-II', versions: { WordPress: '7.2', WooCommerce: '11.4.1', PHP: '8.3', 'Order Print Station': '0.1.0' } });
	for (const part of ['WordPress: 7.2', 'WooCommerce: 11.4.1', 'PHP: 8.3', 'Order Print Station: 0.1.0', 'Chrome/143', 'bluetooth', '80 mm', '42', 'text', 'MPT-II', 'timeout']) assert.ok(text.includes(part), part);
	assert.doesNotMatch(text, /secret-device|https?:|localhost|Ana|1042/);
});
