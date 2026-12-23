export default async function ({ t, base, control }) {
	const d = await control('dump');
	t.eq(d.plugin_active, true, 'plugin active');
	t.eq(d.hpos_compatible, true, 'declares HPOS support');
	t.eq(d.blocks_compatible, true, 'declares block checkout support');
	await control('plugin', { slug: 'woocommerce/woocommerce.php', active: false, silent: true });
	t.eq((await control('dump')).wc, null, 'WooCommerce is off');
	t.eq((await fetch(base)).status, 200, 'site opens without WooCommerce');
	t.eq((await fetch(`${base}/wp-login.php`)).status, 200, 'login opens without WooCommerce');
	await control('plugin', { slug: 'woocommerce/woocommerce.php', active: true });
	t.eq((await control('dump')).debug_log, '', 'nothing from the plugin in debug.log');
}
