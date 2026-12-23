import { readFileSync } from 'node:fs';
import { moFile } from '../../../tools/i18n-lib.mjs';

export default async function ({ t, base, control }) {
	const d = await control('dump');
	t.eq(d.plugin_active, true, 'plugin active');
	t.eq(d.hpos_compatible, true, 'declares HPOS support');
	t.eq(d.blocks_compatible, true, 'declares block checkout support');
	const pt = await control('translate', { mo: readFileSync(moFile).toString('base64') });
	t.eq([pt[0], pt[1].startsWith('%s pedido espera '), pt[2].startsWith('%s pedidos esperam ')], ['Largura do papel', true, true], 'WordPress reads the pt-BR file, plurals too');
	await control('plugin', { slug: 'woocommerce/woocommerce.php', active: false, silent: true });
	t.eq((await control('dump')).wc, null, 'WooCommerce is off');
	t.eq((await fetch(base)).status, 200, 'site opens without WooCommerce');
	t.eq((await fetch(`${base}/wp-login.php`)).status, 200, 'login opens without WooCommerce');
	await control('plugin', { slug: 'woocommerce/woocommerce.php', active: true });
}
