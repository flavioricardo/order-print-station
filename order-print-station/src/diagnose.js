// From "what came out of the printer?" to what to do about it.
import { availableMethods } from './transports/index.js';

const COLUMNS = [48, 42, 40, 32, 30, 28, 24];

/**
 * @param {'ok' | 'nothing' | 'wrapped' | 'wrong_letters' | 'not_listed'} answer
 * @returns {{ change?: object, advice: string[] }} A device setting to change, and texts to show.
 */
export function nextStep(answer, { device, env, lastError }) {
	const { method, mode, columns } = device;
	const others = availableMethods(env).filter((id) => id !== method);
	if (answer === 'ok') return { advice: ['test_ok'] };
	if (answer === 'wrapped') {
		if (mode === 'image' || method === 'system') return { advice: ['check_width'] };
		const fewer = COLUMNS.find((n) => n < columns);
		return fewer ? { change: { columns: fewer }, advice: ['fewer_letters'] } : { advice: ['check_width', 'copy_report'] };
	}
	if (answer === 'wrong_letters') {
		return mode === 'text' && method !== 'system' ? { change: { mode: 'image' }, advice: ['image_letters'] } : { advice: ['try_other', 'copy_report'] };
	}
	if (answer === 'not_listed') {
		const android = others.includes('rawbt');
		return { advice: ['ble_vs_classic', 'show_all_devices', ...(android ? ['try_rawbt'] : others.map((id) => `try_${id}`))] };
	}
	return {
		advice: [
			!env.isSecureContext && 'needs_https',
			lastError && `error_${lastError}`,
			'check_paper',
			{ serial: 'check_speed', rawbt: 'check_rawbt', system: 'check_driver' }[method],
			'try_other',
		].filter(Boolean),
	};
}

const ALPHABETS = {
	Latn: 'AÁÂÃÄÅÆ Ç É Í Ñ Ö Ø ß Ü áâãä ç é í ñ õ ø ü € £',
	Cyrl: 'АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ ЄІЇҐ',
	Grek: 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ άέήίόύώ',
	Arab: 'ا ب ت ث ج ح خ د ذ ر ز س ش ص ض ط ظ ع غ ف ق ك ل م ن ه و ي',
	Hebr: 'אבגדהוזחטיכלמנסעפצקרשת',
	Hans: '订单 收据 送货 简体中文',
	Hant: '訂單 收據 送貨 繁體中文',
	Jpan: 'あいうえお カキクケコ 注文 配達',
	Kore: '가나다라마바사 주문 배달',
	Thai: 'กขฃคฅฆง ใบเสร็จ',
	Deva: 'अ आ इ ई उ ऊ क ख ग घ रसीद',
};

/** Letters of the shop's language, to see on paper that image mode has them. */
export function alphabet(locale) {
	try {
		return ALPHABETS[new Intl.Locale(locale).maximize().script] ?? ALPHABETS.Latn;
	} catch {
		return ALPHABETS.Latn;
	}
}

/** Text for the support forum. No address, order or customer data. */
export function report({ device, env, lastError, printer, versions }) {
	return [
		...Object.entries(versions).map(([name, version]) => `${name}: ${version}`),
		`Browser: ${env.userAgent}`,
		`HTTPS: ${env.isSecureContext ? 'yes' : 'no'}`,
		`Method: ${device.method}`,
		`Paper: ${device.paper} mm`,
		`Letters per line: ${device.columns}`,
		`Mode: ${device.mode}`,
		...(device.method === 'serial' ? [`Speed: ${device.baud}`] : []),
		`Printer: ${printer || '-'}`,
		`Last error: ${lastError || '-'}`,
	].join('\n');
}
