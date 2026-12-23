<?php
/**
 * Test-only control panel for the E2E suite. Never shipped with the plugin.
 */

add_filter(
	'opstation_now',
	static function ( $now ) {
		return $now + (int) get_option( 'e2e_clock' );
	}
);

// Keeps mail inside the test instead of sending it.
add_filter(
	'pre_wp_mail',
	static function ( $pre, $atts ) {
		$mails   = (array) get_option( 'e2e_mails', array() );
		$mails[] = array(
			'to'      => $atts['to'],
			'subject' => $atts['subject'],
			'message' => $atts['message'],
		);
		update_option( 'e2e_mails', $mails, false );
		return true;
	},
	10,
	2
);

function e2e_order( array $body ): int {
	$order = new WC_Order();
	$order->set_currency( $body['currency'] ?? get_woocommerce_currency() );
	$order->set_address(
		array(
			'first_name' => 'Ana',
			'last_name'  => 'Souza',
			'address_1'  => 'Rua das Flores, 10',
			'city'       => 'Sao Paulo',
			'country'    => 'BR',
			'state'      => 'SP',
			'postcode'   => '01000-000',
			'phone'      => '11 99999-0000',
		),
		'billing'
	);
	foreach ( $body['items'] ?? array( array( 'name' => 'Cake' ) ) as $row ) {
		$item = new WC_Order_Item_Product();
		$item->set_name( $row['name'] );
		$item->set_quantity( $row['qty'] ?? 1 );
		$item->set_subtotal( $row['total'] ?? 10 );
		$item->set_total( $row['total'] ?? 10 );
		$order->add_item( $item );
	}
	if ( isset( $body['note'] ) ) {
		$order->set_customer_note( $body['note'] );
	}
	if ( isset( $body['shipping_method'] ) ) {
		$shipping = new WC_Order_Item_Shipping();
		$shipping->set_method_id( $body['shipping_method'] );
		$shipping->set_method_title( 'Shipping' );
		$shipping->set_total( 5 );
		$order->add_item( $shipping );
	}
	if ( isset( $body['age'] ) ) {
		$order->set_date_created( \OrderPrintStation\Clock::now() - (int) $body['age'] );
	}
	$order->calculate_totals( false );
	$order->set_status( $body['status'] ?? 'pending' );
	return $order->save();
}

function e2e_plugin_log(): string {
	$file = WP_CONTENT_DIR . '/debug.log';
	$log  = file_exists( $file ) ? (string) file_get_contents( $file ) : '';
	return implode( "\n", preg_grep( '/order-print-station|OrderPrintStation|opstation/i', explode( "\n", $log ) ) );
}

add_action(
	'wp_loaded',
	static function () {
		if ( empty( $_GET['e2e'] ) ) {
			return;
		}
		global $wpdb;
		$body = (array) json_decode( (string) file_get_contents( 'php://input' ), true );
		$out  = array( 'ok' => true );

		switch ( $_GET['e2e'] ) {
			case 'dump':
				require_once ABSPATH . 'wp-admin/includes/plugin.php';
				$slug     = 'order-print-station/order-print-station.php';
				$features = class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ? \Automattic\WooCommerce\Utilities\FeaturesUtil::get_compatible_features_for_plugin( $slug ) : array();
				$ok       = (array) ( $features['compatible'] ?? array() );
				$out      = array(
					'wp'                => get_bloginfo( 'version' ),
					'wc'                => defined( 'WC_VERSION' ) ? WC_VERSION : null,
					'php'               => PHP_VERSION,
					'plugin_active'     => is_plugin_active( $slug ),
					'hpos_compatible'   => in_array( 'custom_order_tables', $ok, true ),
					'blocks_compatible' => in_array( 'cart_checkout_blocks', $ok, true ),
					'debug_log'         => e2e_plugin_log(),
				);
				break;
			case 'reset':
				if ( $wpdb->get_var( "SHOW TABLES LIKE '{$wpdb->prefix}opstation_jobs'" ) ) {
					$wpdb->query( "DELETE FROM {$wpdb->prefix}opstation_jobs" );
				}
				foreach ( array( 'opstation_settings', 'opstation_station', 'opstation_last_catch_up', 'opstation_last_email', 'e2e_clock', 'e2e_mails' ) as $name ) {
					delete_option( $name );
				}
				break;
			case 'clock':
				update_option( 'e2e_clock', (int) $body['offset'], false );
				break;
			case 'option':
				foreach ( $body as $name => $value ) {
					null === $value ? delete_option( $name ) : update_option( $name, $value );
				}
				break;
			case 'order':
				$out = array( 'id' => e2e_order( $body ) );
				break;
			case 'status':
				$order = wc_get_order( $body['id'] );
				$order->set_status( $body['status'] );
				$order->save();
				break;
			case 'refund':
				$refund = wc_create_refund(
					array(
						'order_id' => $body['id'],
						'amount'   => 1,
					)
				);
				$out    = array( 'id' => is_wp_error( $refund ) ? $refund->get_error_message() : $refund->get_id() );
				break;
			case 'get-order':
				$order = wc_get_order( $body['id'] );
				$out   = $order ? array( 'status' => $order->get_status() ) : null;
				break;
			case 'shop':
				update_option( 'woocommerce_coming_soon', 'no' );
				update_option(
					'woocommerce_cod_settings',
					array(
						'enabled'            => 'yes',
						'title'              => 'Cash on delivery',
						'enable_for_virtual' => 'yes',
					)
				);
				$product = new WC_Product_Simple();
				$product->set_name( 'Virtual cake' );
				$product->set_regular_price( '10' );
				$product->set_virtual( true );
				$out = array( 'product' => $product->save() );
				break;
			case 'drop-table':
				$wpdb->query( "DROP TABLE {$wpdb->prefix}opstation_jobs" );
				break;
			case 'wc-log':
				$log = '';
				foreach ( (array) glob( WC_LOG_DIR . '*order-print-station*' ) as $file ) {
					$log .= file_get_contents( $file );
				}
				$out = array( 'log' => $log );
				break;
			case 'mails':
				$out = (array) get_option( 'e2e_mails', array() );
				break;
			case 'plugin':
				require_once ABSPATH . 'wp-admin/includes/plugin.php';
				if ( $body['active'] ) {
					$error = activate_plugin( $body['slug'] );
					$out   = array( 'error' => is_wp_error( $error ) ? $error->get_error_message() : null );
				} else {
					// Silent: skips the dependency check, as a manual folder removal would.
					deactivate_plugins( $body['slug'], ! empty( $body['silent'] ) );
				}
				break;
			case 'call':
				try {
					$args = array_map(
						static function ( $arg ) {
							return is_array( $arg ) && isset( $arg['__order'] ) ? wc_get_order( $arg['__order'] ) : $arg;
						},
						(array) ( $body['args'] ?? array() )
					);
					$out  = array( 'result' => call_user_func_array( array( 'OrderPrintStation\\' . $body['class'], $body['method'] ), $args ) );
				} catch ( \Throwable $e ) {
					$out = array( 'error' => get_class( $e ) . ': ' . $e->getMessage() );
				}
				break;
		}

		header( 'Content-Type: application/json' );
		echo wp_json_encode( $out );
		exit;
	},
	1
);
