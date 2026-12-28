<?php
/**
 * Says so when orders wait and nothing is printing them. Also sweeps and tidies
 * the queue on a schedule, since no browser may be open to do it.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Watchdog {

	const LATE_AFTER  = 300;
	const EMAIL_EVERY = HOUR_IN_SECONDS;
	const GROUP       = 'order-print-station';
	const SCHEDULE    = array(
		'opstation_check'   => 5 * MINUTE_IN_SECONDS,
		'opstation_cleanup' => DAY_IN_SECONDS,
	);

	public static function register(): void {
		add_action( 'admin_init', array( self::class, 'schedule' ) );
		add_action( 'opstation_check', array( self::class, 'run_check' ) );
		add_action( 'opstation_cleanup', array( self::class, 'run_cleanup' ) );
		add_action( 'admin_notices', array( self::class, 'notice' ) );
	}

	public static function schedule(): void {
		// wp-admin calls admin-ajax.php in the background: one still running would bring the tasks back after deactivation.
		if ( wp_doing_ajax() ) {
			return;
		}
		foreach ( self::SCHEDULE as $hook => $every ) {
			if ( ! as_has_scheduled_action( $hook, array(), self::GROUP ) ) {
				as_schedule_recurring_action( time() + $every, $every, $hook, array(), self::GROUP, true );
			}
		}
	}

	public static function unschedule(): void {
		if ( function_exists( 'as_unschedule_all_actions' ) ) {
			foreach ( array_keys( self::SCHEDULE ) as $hook ) {
				as_unschedule_all_actions( $hook );
			}
		}
	}

	public static function run_check(): void {
		$now = Clock::now();
		Queue::expire( $now );
		Intake::catch_up( $now );
		self::check( $now );
	}

	public static function run_cleanup(): void {
		Queue::cleanup( Clock::now() );
	}

	public static function is_late( int $now ): bool {
		if ( Station::active( $now ) ) {
			return false;
		}
		$oldest = Queue::oldest_waiting();
		return null !== $oldest && $now - $oldest > self::LATE_AFTER;
	}

	private static function message(): string {
		$count = Queue::count_waiting();
		/* translators: %s: number of orders. */
		return sprintf( _n( '%s order is waiting to be printed and no Print Station is open.', '%s orders are waiting to be printed and no Print Station is open.', $count, 'order-print-station' ), number_format_i18n( $count ) );
	}

	/** E-mails whoever receives new orders, at most once an hour. */
	public static function check( int $now ): void {
		if ( ! Settings::get()['email_alert'] || ! self::is_late( $now ) || $now - (int) get_option( 'opstation_last_email' ) < self::EMAIL_EVERY ) {
			return;
		}
		update_option( 'opstation_last_email', $now, false );
		$emails = WC()->mailer()->get_emails();
		$to     = isset( $emails['WC_Email_New_Order'] ) ? $emails['WC_Email_New_Order']->get_recipient() : '';
		wp_mail(
			$to ? $to : get_option( 'admin_email' ),
			/* translators: %s: shop name. */
			sprintf( __( '[%s] Orders are waiting to be printed', 'order-print-station' ), Ticket::plain( get_bloginfo( 'name' ) ) ),
			self::message() . "\n\n" . __( 'Open the Print Station on the device next to the printer:', 'order-print-station' ) . "\n" . Admin::url() . "\n"
		);
	}

	/** Only on the Dashboard and among the orders. Goes away once the orders print or are skipped. */
	public static function notice(): void {
		$screen = get_current_screen();
		if ( ! $screen || ! in_array( $screen->id, array( 'dashboard', 'woocommerce_page_wc-orders', 'admin_page_wc-orders', 'edit-shop_order', 'shop_order' ), true ) || ! Rest::can() || ! self::is_late( Clock::now() ) ) {
			return;
		}
		wp_admin_notice(
			esc_html( self::message() ) . ' <a href="' . esc_url( Admin::url() ) . '">' . esc_html__( 'Open Print Station', 'order-print-station' ) . '</a>',
			array( 'type' => 'warning' )
		);
	}
}
