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
		if ( $screen && in_array( $screen->id, array( 'woocommerce_page_wc-orders', 'edit-shop_order' ), true ) ) {
			wp_add_inline_style( 'woocommerce_admin_styles', '.wc-action-button.opstation-print::after{font-family:dashicons;content:"\f193"}' );
		}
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
