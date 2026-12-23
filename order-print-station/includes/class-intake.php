<?php
/**
 * Moves orders into the queue: as they are paid, and by sweeping for missed ones.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Intake {

	public static function register(): void {
		foreach ( Settings::STATUSES as $status ) {
			add_action( 'woocommerce_order_status_' . $status, array( self::class, 'on_status' ) );
		}
	}

	/**
	 * Runs inside the checkout, so nothing may escape from here.
	 *
	 * @param int $order_id Order that just reached a printable status.
	 */
	public static function on_status( $order_id ): void {
		try {
			$now   = Clock::now();
			$order = wc_get_order( $order_id );
			if ( $order instanceof \WC_Order && self::eligible( $order, $now ) ) {
				Queue::enqueue( $order->get_id(), 'auto', $now );
			}
		} catch ( \Throwable $error ) {
			self::log( (int) $order_id, $error );
		}
	}

	public static function eligible( \WC_Order $order, int $now ): bool {
		$settings = Settings::get();
		$created  = $order->get_date_created();
		if ( ! $settings['auto'] || ! $created || 'shop_order' !== $order->get_type() || ! in_array( $order->get_status(), $settings['statuses'], true ) ) {
			return false;
		}
		return $created->getTimestamp() >= self::oldest( $settings, $now );
	}

	/** Finished jobs are deleted after Queue::KEEP, and with them the proof that an order already printed. */
	private static function oldest( array $settings, int $now ): int {
		return max( $settings['auto_since'], $now - Queue::KEEP );
	}

	/** Queues recent orders that should be there and are not. Those already in a status when it was chosen stay out. */
	public static function catch_up( int $now ): int {
		$settings = Settings::get();
		if ( ! $settings['auto'] ) {
			return 0;
		}
		$ids   = wc_get_orders(
			array(
				'type'          => 'shop_order',
				'status'        => $settings['statuses'],
				'date_created'  => '>=' . self::oldest( $settings, $now ),
				'date_modified' => '>=' . ( $now - DAY_IN_SECONDS ),
				'orderby'       => 'date',
				'order'         => 'DESC',
				'limit'         => 200,
				'return'        => 'ids',
			)
		);
		$added = 0;
		foreach ( Queue::without_job( array_reverse( $ids ) ) as $id ) {
			try {
				$order = wc_get_order( $id );
				if ( ! $order instanceof \WC_Order || ! self::eligible( $order, $now ) || $order->get_date_created()->getTimestamp() < ( $settings['status_since'][ $order->get_status() ] ?? 0 ) ) {
					continue;
				}
				if ( Queue::enqueue( $id, 'auto', $now ) ) {
					++$added;
				}
			} catch ( \Throwable $error ) {
				self::log( $id, $error );
			}
		}
		return $added;
	}

	private static function log( int $order_id, \Throwable $error ): void {
		wc_get_logger()->error(
			sprintf( 'Order %d did not enter the print queue: %s', $order_id, $error->getMessage() ),
			array( 'source' => 'order-print-station' )
		);
	}
}
