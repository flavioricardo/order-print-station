<?php
/**
 * Turns an order into the plain data every kind of ticket is drawn from.
 *
 * Nothing is recalculated: amounts are the ones the order recorded, read through
 * public WooCommerce methods so other plugins' changes show up here too.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Ticket {

	/** HTML to text. */
	public static function plain( string $html ): string {
		$text = wp_strip_all_tags( (string) preg_replace( '#<br\s*/?>#i', "\n", $html ) );
		return self::clean( $text );
	}

	/**
	 * Text someone typed, which WordPress may store with entities. Control bytes
	 * go, because a printer would obey them.
	 */
	public static function clean( string $text ): string {
		$text = html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		$text = str_replace( array( "\r\n", "\r", "\xc2\xa0", "\xe2\x80\xaf" ), array( "\n", "\n", ' ', ' ' ), $text );
		if ( ! preg_match( '//u', $text ) ) {
			$text = (string) iconv( 'UTF-8', 'UTF-8//IGNORE', $text );
		}
		return trim( (string) preg_replace( '/[\x{00}-\x{09}\x{0b}-\x{1f}\x{7f}-\x{9f}]/u', '', $text ) );
	}

	/**
	 * Runs in the shop's language. The station's user may read wp-admin in another.
	 */
	private static function in_shop_language( callable $make ): array {
		$switched = switch_to_locale( get_locale() );
		try {
			return (array) $make();
		} finally {
			if ( $switched ) {
				restore_previous_locale();
			}
		}
	}

	public static function build( \WC_Order $order ): array {
		return self::in_shop_language(
			static function () use ( $order ) {
				/**
				 * Filters what is printed for an order.
				 *
				 * @param array     $ticket Ticket data. Text only, no HTML.
				 * @param \WC_Order $order  The order.
				 */
				return apply_filters( 'order_print_station_ticket', self::from_order( $order ), $order );
			}
		);
	}

	private static function from_order( \WC_Order $order ): array {
		$totals  = array();
		$total   = self::line( __( 'Total', 'order-print-station' ), '' );
		$payment = null;
		foreach ( $order->get_order_item_totals() as $key => $row ) {
			// After a partial refund the total comes with the old amount struck through.
			$row['value'] = preg_replace( '#<del\b.*?</del>#s', '', (string) $row['value'] );
			$line = self::line( rtrim( self::plain( (string) $row['label'] ), ': ' ), self::plain( (string) $row['value'] ) );
			if ( 'order_total' === $key ) {
				$total = $line;
			} elseif ( 'payment_method' === $key ) {
				$payment = $line;
			} else {
				$totals[] = $line;
			}
		}

		$service = self::service( $order );
		$created = $order->get_date_created();
		$note    = self::clean( (string) $order->get_customer_note() );
		$code    = $order->get_currency();

		return array(
			'shop'          => self::plain( get_bloginfo( 'name' ) ),
			'number'        => self::plain( (string) $order->get_order_number() ),
			'datetime'      => $created ? self::plain( wc_format_datetime( $created, self::date_format() ) ) : '',
			'service'       => $service,
			'service_label' => self::service_label( $service ),
			'items'         => self::items( $order ),
			'totals'        => $totals,
			'total'         => $total,
			'payment'       => $payment,
			'customer'      => self::customer( $order, $service ),
			'note'          => '' === $note ? null : self::line( __( 'Note', 'order-print-station' ), $note ),
			'currency'      => array(
				'code'   => $code,
				'symbol' => self::plain( get_woocommerce_currency_symbol( $code ) ),
			),
			'marks'         => array(),
			'sample'        => false,
		);
	}

	private static function line( string $label, string $value ): array {
		return array(
			'label' => $label,
			'value' => $value,
		);
	}

	private static function date_format(): string {
		return get_option( 'date_format' ) . ' ' . get_option( 'time_format' );
	}

	private static function items( \WC_Order $order ): array {
		$items = array();
		foreach ( $order->get_items() as $item ) {
			$details = array();
			foreach ( $item->get_formatted_meta_data() as $meta ) {
				$details[] = self::plain( (string) $meta->display_key ) . ': ' . self::plain( (string) $meta->display_value );
			}
			$items[] = array(
				'qty'     => $item->get_quantity(),
				'name'    => self::plain( $item->get_name() ),
				'details' => $details,
				'total'   => self::plain( $order->get_formatted_line_subtotal( $item ) ),
			);
		}
		return $items;
	}

	/** Orders without a shipping method say nothing: guessing would mislead the kitchen. */
	public static function service( \WC_Order $order ): ?string {
		$service = null;
		foreach ( $order->get_shipping_methods() as $method ) {
			if ( ! in_array( $method->get_method_id(), array( 'local_pickup', 'pickup_location' ), true ) ) {
				return 'delivery';
			}
			$service = 'pickup';
		}
		return $service;
	}

	public static function service_label( ?string $service ): string {
		if ( 'delivery' === $service ) {
			return __( 'DELIVERY', 'order-print-station' );
		}
		return 'pickup' === $service ? __( 'PICKUP', 'order-print-station' ) : '';
	}

	private static function customer( \WC_Order $order, ?string $service ): array {
		$shipping = 'pickup' !== $service && $order->has_shipping_address();
		$name     = $shipping ? trim( $order->get_formatted_shipping_full_name() ) : '';
		$name     = '' === $name ? $order->get_formatted_billing_full_name() : $name;
		$phone    = $shipping && $order->get_shipping_phone() ? $order->get_shipping_phone() : $order->get_billing_phone();
		$address  = '';
		if ( 'pickup' !== $service ) {
			$parts = array_diff_key( $order->get_address( $shipping ? 'shipping' : 'billing' ), array_flip( array( 'first_name', 'last_name', 'email', 'phone' ) ) );
			// Without a street there is only a country code left, which helps nobody.
			$address = '' === (string) ( $parts['address_1'] ?? '' ) ? '' : (string) WC()->countries->get_formatted_address( $parts );
		}

		$lines = array();
		foreach (
			array(
				array( __( 'Customer', 'order-print-station' ), self::clean( $name ) ),
				array( __( 'Phone', 'order-print-station' ), self::clean( $phone ) ),
				array( __( 'Address', 'order-print-station' ), self::plain( $address ) ),
			) as list( $label, $value )
		) {
			if ( '' !== $value ) {
				$lines[] = self::line( $label, $value );
			}
		}
		return $lines;
	}

	/** Made-up order for the test print. */
	public static function sample(): array {
		return self::in_shop_language( array( self::class, 'sample_order' ) );
	}

	private static function sample_order(): array {
		$code  = get_woocommerce_currency();
		$price = static function ( float $amount ) use ( $code ): string {
			return self::plain( wc_price( $amount, array( 'currency' => $code ) ) );
		};
		return array(
			'shop'          => self::plain( get_bloginfo( 'name' ) ),
			'number'        => '1234',
			'datetime'      => self::plain( (string) wp_date( self::date_format(), Clock::now() ) ),
			'service'       => 'delivery',
			'service_label' => self::service_label( 'delivery' ),
			'items'         => array(
				array(
					'qty'     => 2,
					'name'    => __( 'Large pizza with a name long enough to need two lines', 'order-print-station' ),
					'details' => array( __( 'Extra cheese', 'order-print-station' ) ),
					'total'   => $price( 40 ),
				),
				array(
					'qty'     => 1,
					'name'    => __( 'Orange juice', 'order-print-station' ),
					'details' => array(),
					'total'   => $price( 6 ),
				),
			),
			'totals'        => array( self::line( __( 'Subtotal', 'order-print-station' ), $price( 46 ) ), self::line( __( 'Shipping', 'order-print-station' ), $price( 5 ) ) ),
			'total'         => self::line( __( 'Total', 'order-print-station' ), $price( 51 ) ),
			'payment'       => self::line( __( 'Payment', 'order-print-station' ), __( 'Cash', 'order-print-station' ) ),
			'customer'      => array( self::line( __( 'Customer', 'order-print-station' ), __( 'Sample customer', 'order-print-station' ) ) ),
			'note'          => self::line( __( 'Note', 'order-print-station' ), __( 'This is a test, not an order.', 'order-print-station' ) ),
			'currency'      => array(
				'code'   => $code,
				'symbol' => self::plain( get_woocommerce_currency_symbol( $code ) ),
			),
			'marks'         => array( __( 'TEST', 'order-print-station' ) ),
			'sample'        => true,
		);
	}
}
