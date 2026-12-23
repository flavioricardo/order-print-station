<?php
/**
 * Plugin Name:       Order Print Station for WooCommerce
 * Plugin URI:        https://github.com/flavioricardo/order-print-station
 * Description:       Print new WooCommerce orders on the thermal printer you already have, straight from the browser. No account, no cloud service.
 * Version:           0.1.0
 * Requires at least: 7.1
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * WC requires at least: 11.3
 * WC tested up to:   11.4
 * Author:            Flávio Ricardo
 * Author URI:        https://profiles.wordpress.org/flavioricardo/
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       order-print-station
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

define( 'OPSTATION_VERSION', '0.1.0' );
define( 'OPSTATION_FILE', __FILE__ );

foreach ( glob( __DIR__ . '/includes/class-*.php' ) as $opstation_file ) {
	require_once $opstation_file;
}
unset( $opstation_file );

add_action(
	'before_woocommerce_init',
	static function () {
		if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'cart_checkout_blocks', __FILE__, true );
		}
	}
);

register_activation_hook( __FILE__, array( Queue::class, 'install' ) );
register_deactivation_hook( __FILE__, array( Watchdog::class, 'unschedule' ) );

add_action(
	'plugins_loaded',
	static function () {
		if ( ! class_exists( 'WooCommerce' ) ) {
			return;
		}
		Queue::maybe_install();
		Intake::register();
		Rest::register();
		Admin::register();
		Watchdog::register();
	}
);
