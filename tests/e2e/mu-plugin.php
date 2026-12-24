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

add_filter(
	'order_print_station_ticket',
	static function ( $ticket, $order ) {
		if ( get_option( 'e2e_ticket_filter' ) ) {
			$ticket['customer'][] = array(
				'label' => 'Tax ID',
				'value' => 'for ' . $order->get_id(),
			);
		}
		if ( get_option( 'e2e_ticket_throws' ) ) {
			throw new RuntimeException( 'e2e ticket' );
		}
		if ( get_option( 'e2e_ticket_locale' ) ) {
			$ticket['shop'] = determine_locale();
		}
		return $ticket;
	},
	10,
	2
);

// Building WooCommerce's own e-mails crashes PHP 7.4 in WASM, with or without this plugin.
if ( PHP_VERSION_ID < 80000 ) {
	add_filter(
		'woocommerce_email_classes',
		static function ( $emails ) {
			foreach ( $emails as $email ) {
				$email->enabled = 'no';
			}
			return $emails;
		},
		99
	);
}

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
		if ( isset( $row['tax'] ) ) {
			$item->set_taxes( array( 'total' => array( 1 => $row['tax'] ), 'subtotal' => array( 1 => $row['tax'] ) ) );
		}
		if ( isset( $row['product'] ) ) {
			$item->set_product_id( $row['product'] );
		}
		foreach ( $row['meta'] ?? array() as $key => $value ) {
			$item->add_meta_data( $key, $value );
		}
		$order->add_item( $item );
	}
	if ( isset( $body['fee'] ) ) {
		$fee = new WC_Order_Item_Fee();
		$fee->set_name( 'Packaging' );
		$fee->set_total( $body['fee'] );
		$order->add_item( $fee );
	}
	if ( isset( $body['ship_to'] ) ) {
		$order->set_address( $body['ship_to'], 'shipping' );
	}
	if ( isset( $body['payment'] ) ) {
		$order->set_payment_method_title( $body['payment'] );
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

// After the 'translate' control, 'e2e_translated' keeps the plugin in Portuguese on every page.
add_action(
	'init',
	static function () {
		if ( get_option( 'e2e_translated' ) ) {
			load_textdomain( 'order-print-station', get_temp_dir() . 'opstation-e2e.mo' );
		}
	},
	1
);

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
					'hpos'              => class_exists( '\Automattic\WooCommerce\Utilities\OrderUtil' ) && \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled(),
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
				foreach ( array( 'opstation_settings', 'opstation_station', 'opstation_seen', 'opstation_last_catch_up', 'opstation_unpaid', 'opstation_last_email', 'e2e_clock', 'e2e_mails', 'e2e_ticket_filter', 'e2e_ticket_throws', 'e2e_ticket_locale', 'e2e_translated' ) as $name ) {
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
			case 'post-draft':
				// What Add order leaves behind with orders stored as posts.
				$out = array( 'id' => wp_insert_post( array( 'post_type' => 'shop_order', 'post_status' => 'auto-draft' ) ) );
				break;
			case 'paid':
				$order = wc_get_order( $body['id'] );
				$order->set_date_paid( \OrderPrintStation\Clock::now() - (int) $body['age'] );
				$order->save();
				break;
			case 'user':
				if ( ! username_exists( $body['login'] ) ) {
					$user = wp_insert_user(
						array(
							'user_login' => $body['login'],
							'user_pass'  => 'password',
							'user_email' => $body['login'] . '@example.com',
							'role'       => $body['role'],
						)
					);
				}
				break;
			case 'admin-locale':
				update_user_meta( 1, 'locale', $body['locale'] );
				break;
			case 'delete-order':
				$order = wc_get_order( $body['id'] );
				$order->delete( ! empty( $body['force'] ) );
				break;
			case 'delete-post':
				wp_delete_post( $body['id'], true );
				break;
			case 'wc-totals':
				$out = array_map(
					static function ( $row ) {
						return array( trim( wp_strip_all_tags( $row['label'] ), ': ' ), trim( html_entity_decode( str_replace( '&nbsp;', ' ', wp_strip_all_tags( $row['value'] ) ) ) ) );
					},
					wc_get_order( $body['id'] )->get_order_item_totals()
				);
				break;
			case 'refund':
				$refund = wc_create_refund(
					array(
						'order_id' => $body['id'],
						'amount'   => $body['amount'] ?? 1,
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
			case 'hpos':
				$sync = wc_get_container()->get( \Automattic\WooCommerce\Internal\DataStores\Orders\DataSynchronizer::class );
				if ( ! $sync->check_orders_table_exists() ) {
					$sync->create_database_tables();
				}
				// Straight to the database: WooCommerce refuses the switch while old test orders are unsynced.
				$wpdb->update( $wpdb->options, array( 'option_value' => $body['on'] ? 'yes' : 'no' ), array( 'option_name' => 'woocommerce_custom_orders_table_enabled' ) );
				wp_cache_flush();
				// The list hides its actions column until the user shows it.
				update_user_meta( 1, 'managewoocommerce_page_wc-orderscolumnshidden', array() );
				update_user_meta( 1, 'manageedit-shop_ordercolumnshidden', array() );
				break;
			case 'leftovers':
				$out = array(
					'table'     => (bool) $wpdb->get_var( "SHOW TABLES LIKE '{$wpdb->prefix}opstation_jobs'" ),
					'options'   => array_values( $wpdb->get_col( "SELECT option_name FROM {$wpdb->options} WHERE option_name LIKE 'opstation%'" ) ),
					'scheduled' => array_values( array_filter( array( 'opstation_check', 'opstation_cleanup' ), 'as_has_scheduled_action' ) ),
				);
				break;
			case 'uninstall':
				require_once ABSPATH . 'wp-admin/includes/plugin.php';
				// Runs uninstall.php without deleting the files.
				uninstall_plugin( $body['slug'] );
				break;
			case 'clear-orders':
				$out = array( 'posts' => (int) $wpdb->query( "DELETE FROM {$wpdb->posts} WHERE post_type LIKE 'shop_order%'" ), 'hpos' => (int) $wpdb->query( "DELETE FROM {$wpdb->prefix}wc_orders" ) );
				wp_cache_flush();
				break;
			case 'touch-race':
				// The old station polls: it reads that it owns the queue, and another device takes over before it writes.
				$before = get_option( 'opstation_station' );
				OrderPrintStation\Station::start( 'new-tab', 'new-device', 'New', true, time() );
				$stale = static function () use ( $before ) {
					return $before;
				};
				add_filter( 'pre_option_opstation_station', $stale );
				OrderPrintStation\Station::touch( $before['id'], time() );
				remove_filter( 'pre_option_opstation_station', $stale );
				$out = array( 'owner' => OrderPrintStation\Station::active( time() )['id'] );
				break;
			case 'clear-log':
				if ( file_exists( WP_CONTENT_DIR . '/debug.log' ) ) {
					file_put_contents( WP_CONTENT_DIR . '/debug.log', '' );
				}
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
			case 'translate':
				$mo = get_temp_dir() . 'opstation-e2e.mo';
				file_put_contents( $mo, base64_decode( $body['mo'] ) );
				load_textdomain( 'order-print-station', $mo, 'pt_BR' );
				$one  = '%s order is waiting to be printed and no Print Station is open.';
				$many = '%s orders are waiting to be printed and no Print Station is open.';
				$out  = array( __( 'Paper width', 'order-print-station' ), _n( $one, $many, 1, 'order-print-station' ), _n( $one, $many, 2, 'order-print-station' ) );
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
