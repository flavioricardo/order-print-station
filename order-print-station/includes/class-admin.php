<?php
/**
 * What shows up in wp-admin: the menu item, the page and the Print buttons.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Admin {

	const PAGE   = 'order-print-station';
	const ACTION = 'opstation_print';

	public static function register(): void {
		add_action( 'admin_menu', array( self::class, 'menu' ), 60 );
		add_action( 'admin_enqueue_scripts', array( self::class, 'assets' ) );
		add_filter( 'woocommerce_admin_order_actions', array( self::class, 'list_button' ), 10, 2 );
		add_action( 'woocommerce_order_actions_end', array( self::class, 'edit_button' ) );
		add_action( 'admin_post_' . self::ACTION, array( self::class, 'handle_print' ) );
		add_action( 'admin_notices', array( self::class, 'queued_notice' ) );
		add_filter( 'removable_query_args', array( self::class, 'one_time_args' ) );
	}

	public static function url(): string {
		return admin_url( 'admin.php?page=' . self::PAGE );
	}

	public static function menu(): void {
		$title = __( 'Print Station', 'order-print-station' );
		add_submenu_page( 'woocommerce', $title, $title, 'edit_shop_orders', self::PAGE, array( self::class, 'page' ) );
	}

	public static function page(): void {
		echo '<div class="wrap"><h1>' . esc_html__( 'Print Station', 'order-print-station' ) . '</h1><div id="opstation-root"></div></div>';
	}

	/** Gives the button in the order list a printer icon, as WooCommerce does with its own. */
	public static function assets(): void {
		$screen = get_current_screen();
		if ( $screen && 'woocommerce_page_' . self::PAGE === $screen->id ) {
			self::station_assets();
		}
		if ( $screen && in_array( $screen->id, array( 'woocommerce_page_wc-orders', 'admin_page_wc-orders', 'edit-shop_order' ), true ) ) {
			wp_add_inline_style( 'woocommerce_admin_styles', '.wc-action-button.opstation-print::after{font-family:dashicons;content:"\f193"}' );
		}
	}

	private static function station_assets(): void {
		wp_enqueue_style( 'opstation', plugins_url( 'assets/station.css', OPSTATION_FILE ), array(), OPSTATION_VERSION );
		wp_enqueue_script( 'opstation', plugins_url( 'assets/station.js', OPSTATION_FILE ), array( 'wp-api-fetch' ), OPSTATION_VERSION, true );
		$config = array(
			'strings'  => self::strings(),
			'sample'   => Ticket::sample(),
			'user'     => wp_get_current_user()->user_login,
			'locale'   => str_replace( '_', '-', get_locale() ),
			'versions' => array(
				'WordPress'           => get_bloginfo( 'version' ),
				'WooCommerce'         => WC_VERSION,
				'PHP'                 => PHP_VERSION,
				'Order Print Station' => OPSTATION_VERSION,
			),
			'urls'     => array(
				'ticker' => plugins_url( 'assets/ticker-worker.js?ver=' . OPSTATION_VERSION, OPSTATION_FILE ),
				'login'  => wp_login_url( self::url() ),
			),
		);
		wp_add_inline_script( 'opstation', 'window.opstationConfig = ' . wp_json_encode( $config, JSON_HEX_TAG | JSON_HEX_AMP | JSON_UNESCAPED_SLASHES ) . ';', 'before' );
	}

	/** Every text of the station page. */
	private static function strings(): array {
		return array(
			'status_connected'      => __( 'Ready to print', 'order-print-station' ),
			/* translators: %s: printer name. */
			'status_connected_to'   => __( 'Connected to %s', 'order-print-station' ),
			'status_no_printer'     => __( 'Printer not connected', 'order-print-station' ),
			'status_stopped'        => __( 'Stopped', 'order-print-station' ),
			'status_replaced'       => __( 'Stopped: another device is printing', 'order-print-station' ),
			'status_offline'        => __( 'No connection to your site', 'order-print-station' ),
			'status_logged_out'     => __( 'Logged out', 'order-print-station' ),
			'start'                 => __( 'Start', 'order-print-station' ),
			'starting'              => __( 'Starting…', 'order-print-station' ),
			'printer'               => __( 'Printer and settings', 'order-print-station' ),
			'disconnect'            => __( 'Disconnect', 'order-print-station' ),
			'change_printer'        => __( 'Change printer', 'order-print-station' ),
			'connect'               => __( 'Connect', 'order-print-station' ),
			'auto'                  => __( 'Print new orders automatically', 'order-print-station' ),
			'keep_open'             => __( 'Keep this page open and the screen on. It beeps when something needs you.', 'order-print-station' ),
			'first_steps'           => __( 'Set up this device: 1. Choose how it prints, below. 2. Press Test print. 3. Press Start.', 'order-print-station' ),
			'next_steps'            => __( 'Not printing yet. Press Test print to try the printer, then press Start.', 'order-print-station' ),
			'alert_auto_off'        => __( 'Automatic printing is off. New orders will not print by themselves.', 'order-print-station' ),
			'turn_on'               => __( 'Turn it on', 'order-print-station' ),
			'waiting_orders'        => __( 'Waiting for new orders.', 'order-print-station' ),
			'no_jobs'               => __( 'No orders in the queue. New orders show up here.', 'order-print-station' ),
			/* translators: %s: device name. */
			'busy'                  => __( '%s is printing now. Only one device prints at a time.', 'order-print-station' ),
			'take_over'             => __( 'Print on this device', 'order-print-station' ),
			'alert_replaced'        => __( 'Another device took over. This one stopped printing.', 'order-print-station' ),
			'alert_logged_out'      => __( 'You were logged out, and orders are not printing. Log in again and come back to this page.', 'order-print-station' ),
			'log_in'                => __( 'Log in', 'order-print-station' ),
			'alert_offline'         => __( 'Orders are not printing. They will print when the connection is back.', 'order-print-station' ),
			'alert_no_printer'      => __( 'The printer is not connected. Turn it on and keep it close. If it does not come back by itself, press Connect.', 'order-print-station' ),
			/* translators: %s: always 1. */
			'alert_old_one'         => __( '%s order has waited more than 30 minutes. Print it now?', 'order-print-station' ),
			/* translators: %s: number of orders. */
			'alert_old'             => __( '%s orders have waited more than 30 minutes. Print them now?', 'order-print-station' ),
			'print_all'             => __( 'Print all', 'order-print-station' ),
			'alert_letters'         => __( 'The last ticket had letters this mode cannot print, and they came out as "?". Image mode prints any alphabet, a bit slower.', 'order-print-station' ),
			'use_image'             => __( 'Use image mode', 'order-print-station' ),
			'print'                 => __( 'Print', 'order-print-station' ),
			'reprint'               => __( 'Reprint', 'order-print-station' ),
			'skip'                  => __( 'Don’t print', 'order-print-station' ),
			'try_again'             => __( 'Try again', 'order-print-station' ),
			'state_waiting'         => __( 'Waiting', 'order-print-station' ),
			'state_sending'         => __( 'Sending…', 'order-print-station' ),
			'state_sent'            => __( '✓ Sent to printer', 'order-print-station' ),
			'state_needs_tap'       => __( 'Press Print', 'order-print-station' ),
			'state_retrying'        => __( 'Did not go through. Trying again.', 'order-print-station' ),
			'state_failed'          => __( '✗ NOT PRINTED', 'order-print-station' ),
			'state_dismissed'       => __( 'Skipped', 'order-print-station' ),
			'reason_cancelled'      => __( 'the order was cancelled', 'order-print-station' ),
			'reason_missing'        => __( 'the order was deleted', 'order-print-station' ),
			/* translators: 1: order number, 2: state, such as "Sent to printer". */
			'order_is'              => __( 'Order #%1$s: %2$s', 'order-print-station' ),
			'how_to_print'          => __( 'How this device prints', 'order-print-station' ),
			'needs_https'           => __( 'Bluetooth and USB only work on pages with HTTPS.', 'order-print-station' ),
			'experimental'          => __( 'Experimental', 'order-print-station' ),
			'experimental_help'     => __( 'Experimental: works with a simulated printer, not yet confirmed on real ones. Run a test print first.', 'order-print-station' ),
			'method_bluetooth'      => __( 'Bluetooth', 'order-print-station' ),
			'method_bluetooth_help' => __( 'For printers with Bluetooth Low Energy (BLE). Prints by itself. Chrome asks for the printer again each time this page is reloaded.', 'order-print-station' ),
			'method_serial'         => __( 'USB or serial port', 'order-print-station' ),
			'method_serial_help'    => __( 'For USB printers that show up as a serial port, and Bluetooth printers paired with Windows. Prints by itself.', 'order-print-station' ),
			'method_rawbt'          => __( 'RawBT app', 'order-print-station' ),
			'method_rawbt_help'     => __( 'For any Bluetooth printer on Android, through the free RawBT app. One tap per order. The app does not say whether the ticket came out.', 'order-print-station' ),
			'method_system'         => __( 'System print window', 'order-print-station' ),
			'method_system_help'    => __( 'For printers installed on this device. One tap per order. The system does not say whether the ticket came out.', 'order-print-station' ),
			'this_device'           => __( 'This device', 'order-print-station' ),
			'paper'                 => __( 'Paper width', 'order-print-station' ),
			'mode'                  => __( 'Print as', 'order-print-station' ),
			'mode_text'             => __( 'Text: fast, without accents', 'order-print-station' ),
			'mode_image'            => __( 'Image: slower, any alphabet', 'order-print-station' ),
			'columns'               => __( 'Letters per line', 'order-print-station' ),
			'speed'                 => __( 'Port speed', 'order-print-station' ),
			'silent'                => __( 'This device prints without the dialog (Chrome in kiosk printing mode)', 'order-print-station' ),
			'choose_printer'        => __( 'Choose printer', 'order-print-station' ),
			'not_listed'            => __( 'My printer is not listed', 'order-print-station' ),
			'whole_shop'            => __( 'Whole shop', 'order-print-station' ),
			'print_on_hold'         => __( 'Also print orders on hold, such as bank transfers not paid yet', 'order-print-station' ),
			'email_alert'           => __( 'E-mail me when orders wait and no Print Station is open', 'order-print-station' ),
			'test'                  => __( 'Test print', 'order-print-station' ),
			'test_printing'         => __( 'Sending the test…', 'order-print-station' ),
			'test_question'         => __( 'What came out of the printer?', 'order-print-station' ),
			'test_again'            => __( 'Test again', 'order-print-station' ),
			'answer_ok'             => __( 'It looks right', 'order-print-station' ),
			'answer_wrapped'        => __( 'Lines are broken or cut', 'order-print-station' ),
			'answer_wrong_letters'  => __( 'Wrong letters', 'order-print-station' ),
			'answer_nothing'        => __( 'Nothing', 'order-print-station' ),
			'test_ok'               => __( 'All set. Press Start to print orders on this device.', 'order-print-station' ),
			'fewer_letters'         => __( 'This paper fits fewer letters per line.', 'order-print-station' ),
			/* translators: %s: number of letters. */
			'use_columns'           => __( 'Use %s letters and test again', 'order-print-station' ),
			'image_letters'         => __( 'This printer uses another letter table. Image mode draws the ticket, so every letter comes out right.', 'order-print-station' ),
			'check_width'           => __( 'Check that the paper width set here is the width of the roll in the printer.', 'order-print-station' ),
			'check_paper'           => __( 'Check that the printer is on, has battery and that the shiny side of the paper faces the print head. A roll put in backwards comes out blank.', 'order-print-station' ),
			'check_speed'           => __( 'Try another port speed. The self-test page of the printer usually shows the right one.', 'order-print-station' ),
			'check_rawbt'           => __( 'Open the RawBT app and print its own test. If that fails, choose the printer inside the app first.', 'order-print-station' ),
			'check_driver'          => __( 'Print the test page of this printer from the system settings. If that fails, the driver needs fixing first.', 'order-print-station' ),
			'try_other'             => __( 'If it still fails, choose another way of printing in Printer and settings.', 'order-print-station' ),
			'copy_report'           => __( 'Copy the diagnosis and ask in the support forum of the plugin.', 'order-print-station' ),
			'ble_vs_classic'        => __( 'Browsers only reach printers with Bluetooth Low Energy (BLE). Many portable printers only have classic Bluetooth and never show up here.', 'order-print-station' ),
			'show_all_devices'      => __( 'The printer may have a name we do not know. Show all devices and look for it.', 'order-print-station' ),
			'show_all'              => __( 'Show all devices', 'order-print-station' ),
			'try_rawbt'             => __( 'Not there either? Install the free RawBT app and choose it in Printer and settings. It reaches classic Bluetooth.', 'order-print-station' ),
			'try_serial'            => __( 'Not there either? Pair the printer in the system settings, then choose USB or serial port here.', 'order-print-station' ),
			'try_system'            => __( 'If the printer has a driver for this device, the system print window works too.', 'order-print-station' ),
			'copy'                  => __( 'Copy diagnosis', 'order-print-station' ),
			'copied'                => __( 'Copied', 'order-print-station' ),
			'close'                 => __( 'Close', 'order-print-station' ),
			'error_cancelled'       => __( 'No printer was chosen.', 'order-print-station' ),
			'error_no_service'      => __( 'This device does not answer like a receipt printer. It may use classic Bluetooth, which browsers cannot reach. Try another way of printing.', 'order-print-station' ),
			'error_not_connected'   => __( 'Could not connect to the printer. Check that it is on, close to this device and not in use by another one.', 'order-print-station' ),
			'error_write_failed'    => __( 'The connection dropped while printing.', 'order-print-station' ),
			'error_timeout'         => __( 'The printer stopped answering.', 'order-print-station' ),
			'error_tap_expired'     => __( 'The site took too long to answer, and the browser no longer let this page open the app. Press Print again.', 'order-print-station' ),
			'error_unsupported'     => __( 'This browser cannot print this way.', 'order-print-station' ),
		);
	}

	private static function print_url( \WC_Order $order ): string {
		return wp_nonce_url( admin_url( 'admin-post.php?action=' . self::ACTION . '&order_id=' . $order->get_id() ), self::ACTION . $order->get_id() );
	}

	/**
	 * @param array     $actions Buttons of one row.
	 * @param \WC_Order $order   Order in that row.
	 */
	public static function list_button( $actions, $order ) {
		$actions['opstation_print'] = array(
			'url'    => self::print_url( $order ),
			'name'   => __( 'Print', 'order-print-station' ),
			'action' => 'opstation-print',
		);
		return $actions;
	}

	/** @param int $order_id Order being edited. */
	public static function edit_button( $order_id ): void {
		$order = wc_get_order( $order_id );
		if ( $order instanceof \WC_Order && ! $order->has_status( array( 'auto-draft', 'trash' ) ) ) {
			echo '<li class="wide"><a class="button opstation-print" href="' . esc_url( self::print_url( $order ) ) . '">' . esc_html__( 'Print ticket', 'order-print-station' ) . '</a></li>';
		}
	}

	public static function handle_print(): void {
		$order_id = absint( $_GET['order_id'] ?? 0 );
		check_admin_referer( self::ACTION . $order_id );
		if ( ! Rest::can() ) {
			wp_die( esc_html__( 'You are not allowed to print orders.', 'order-print-station' ), '', array( 'response' => 403 ) );
		}
		$order = wc_get_order( $order_id );
		if ( ! $order instanceof \WC_Order ) {
			wp_die( esc_html__( 'Order not found.', 'order-print-station' ), '', array( 'response' => 404 ) );
		}
		$result = $order_id;
		try {
			Queue::enqueue( $order_id, 'manual', Clock::now() );
		} catch ( \RuntimeException $error ) {
			wc_get_logger()->error( $error->getMessage(), array( 'source' => 'order-print-station' ) );
			$result = 'failed';
		}
		$back = wp_get_referer();
		wp_safe_redirect( add_query_arg( 'opstation_queued', $result, $back ? $back : self::url() ) );
		exit;
	}

	/** Keeps the notice from coming back on reload. */
	public static function one_time_args( array $args ): array {
		$args[] = 'opstation_queued';
		return $args;
	}

	public static function queued_notice(): void {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- Only picks which message to show.
		$queued = sanitize_key( $_GET['opstation_queued'] ?? '' );
		if ( '' === $queued || ! Rest::can() ) {
			return;
		}
		$order = 'failed' === $queued ? null : wc_get_order( absint( $queued ) );
		if ( ! $order instanceof \WC_Order ) {
			wp_admin_notice( esc_html__( 'The order could not be added to the print queue. See the WooCommerce logs.', 'order-print-station' ), array( 'type' => 'error' ) );
			return;
		}
		$message = Station::active( Clock::now() )
			/* translators: %s: order number. */
			? __( 'Order #%s was sent to the Print Station.', 'order-print-station' )
			/* translators: %s: order number. */
			: __( 'Order #%s is in the print queue. It will print when a Print Station is open.', 'order-print-station' );
		wp_admin_notice(
			esc_html( sprintf( $message, $order->get_order_number() ) ) . ' <a href="' . esc_url( self::url() ) . '">' . esc_html__( 'Open Print Station', 'order-print-station' ) . '</a>',
			array(
				'type'        => 'success',
				'dismissible' => true,
			)
		);
	}
}
