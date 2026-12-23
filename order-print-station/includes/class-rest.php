<?php
/**
 * REST routes used by the Print Station page.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Rest {

	const BASE        = 'order-print-station/v1';
	const SWEEP_EVERY = 60;

	public static function register(): void {
		add_action( 'rest_api_init', array( self::class, 'routes' ) );
		add_filter( 'rest_post_dispatch', array( self::class, 'no_store' ), 10, 3 );
	}

	public static function can(): bool {
		return current_user_can( 'edit_shop_orders' );
	}

	public static function routes(): void {
		$uuid    = array(
			'type'     => 'string',
			'format'   => 'uuid',
			'required' => true,
		);
		$flag    = array(
			'type'    => 'boolean',
			'default' => false,
		);
		$station = array( 'station_id' => $uuid );

		self::route(
			'/station/start',
			'start',
			$station + array(
				'device_id' => $uuid,
				'name'      => array(
					'type'              => 'string',
					'default'           => '',
					'sanitize_callback' => static function ( $name ) {
						return mb_substr( sanitize_text_field( $name ), 0, 60 );
					},
				),
				'takeover'  => $flag,
			)
		);
		self::route(
			'/station/poll',
			'poll',
			$station + array(
				'sending' => array(
					'type'       => 'object',
					'properties' => array(
						'id'    => array( 'type' => 'integer' ),
						'token' => array( 'type' => 'string' ),
					),
				),
			)
		);
		self::route(
			'/jobs/claim',
			'claim',
			$station + array(
				'job_id'      => array(
					'type'    => 'integer',
					'default' => 0,
				),
				'include_old' => $flag,
				'include_tap' => $flag,
			)
		);
		self::route(
			'/jobs/(?P<id>\d+)/finish',
			'finish',
			array(
				'token'      => array(
					'type'     => 'string',
					'required' => true,
				),
				'ok'         => array(
					'type'     => 'boolean',
					'required' => true,
				),
				'error_code' => array(
					'type'              => 'string',
					'default'           => '',
					'sanitize_callback' => 'sanitize_key',
				),
			)
		);
		self::route( '/jobs/(?P<id>\d+)/wait-tap', 'wait_tap' );
		self::route( '/jobs/(?P<id>\d+)/retry', 'retry' );
		self::route( '/jobs/(?P<id>\d+)/dismiss', 'dismiss' );
		self::route( '/jobs/dismiss-old', 'dismiss_old' );
		self::route( '/orders/(?P<id>\d+)/print', 'print_order' );
		self::route(
			'/settings',
			'settings',
			array(
				'auto'        => array( 'type' => 'boolean' ),
				'email_alert' => array( 'type' => 'boolean' ),
				'statuses'    => array(
					'type'  => 'array',
					'items' => array(
						'type' => 'string',
						'enum' => Settings::STATUSES,
					),
				),
			)
		);
	}

	private static function route( string $path, string $method, array $args = array() ): void {
		register_rest_route(
			self::BASE,
			$path,
			array(
				'methods'             => 'POST',
				'callback'            => array( self::class, $method ),
				'permission_callback' => array( self::class, 'can' ),
				'args'                => $args,
			)
		);
	}

	/**
	 * Tickets carry customer data and the queue is live: no cache may keep them.
	 *
	 * @param \WP_HTTP_Response $response Response about to be sent.
	 * @param \WP_REST_Server   $server   Unused.
	 * @param \WP_REST_Request  $request  Request being answered.
	 */
	public static function no_store( $response, $server, $request ) {
		if ( 0 === strpos( $request->get_route(), '/' . self::BASE ) ) {
			$response->header( 'Cache-Control', 'no-store, private' );
		}
		return $response;
	}

	public static function start( \WP_REST_Request $request ) {
		$result = Station::start( $request['station_id'], $request['device_id'], $request['name'], $request['takeover'], Clock::now() );
		if ( ! $result['ok'] ) {
			return new \WP_Error(
				'opstation_busy',
				__( 'Another device is printing.', 'order-print-station' ),
				array(
					'status' => 409,
					'name'   => $result['current']['name'],
				)
			);
		}
		return array( 'active' => true );
	}

	public static function poll( \WP_REST_Request $request ): array {
		Queue::repair();
		$now     = Clock::now();
		$active  = Station::owns( $request['station_id'] );
		$sending = $request['sending'];
		if ( $active ) {
			Station::touch( $request['station_id'], $now );
			if ( isset( $sending['id'], $sending['token'] ) ) {
				Queue::renew( (int) $sending['id'], (string) $sending['token'], $now );
			}
		}
		Queue::expire( $now );
		if ( abs( $now - (int) get_option( 'opstation_last_catch_up' ) ) >= self::SWEEP_EVERY ) {
			update_option( 'opstation_last_catch_up', $now, false );
			Intake::catch_up( $now );
		}
		return array(
			'active'    => $active,
			'jobs'      => array_map(
				static function ( $job ) use ( $now ) {
					return self::view( $job ) + array( 'old' => Queue::is_old( $job, $now ) );
				},
				Queue::visible( $now )
			),
			'old_count' => Queue::count_old( $now ),
			'settings'  => Settings::get(),
			'now'       => $now,
		);
	}

	/** What the list shows. No customer data. */
	private static function view( array $job ): array {
		$order   = wc_get_order( $job['order_id'] );
		$known   = $order instanceof \WC_Order;
		$created = $known ? $order->get_date_created() : null;
		return $job + array(
			'order_number'  => $known ? (string) $order->get_order_number() : (string) $job['order_id'],
			'order_time'    => $created ? wc_format_datetime( $created, get_option( 'time_format' ) ) : '',
			'service_label' => $known ? Ticket::service_label( Ticket::service( $order ) ) : '',
			'edit_url'      => $known ? $order->get_edit_order_url() : '',
		);
	}

	public static function claim( \WP_REST_Request $request ) {
		$now = Clock::now();
		if ( ! Station::owns( $request['station_id'] ) ) {
			return new \WP_Error( 'opstation_not_active', __( 'This device is no longer the Print Station.', 'order-print-station' ), array( 'status' => 409 ) );
		}
		$options = array(
			'job_id'      => $request['job_id'],
			'include_old' => $request['include_old'],
			'include_tap' => $request['include_tap'],
		);
		// Bounded: one request never walks a long list of unprintable orders.
		for ( $i = 0; $i < 20; $i++ ) {
			$job = Queue::claim( $request['station_id'], $now, $options );
			if ( ! $job ) {
				break;
			}
			$token = $job['token'];
			unset( $job['token'] );
			$order  = wc_get_order( $job['order_id'] );
			$reason = self::not_printable( $order, $job );
			if ( $reason ) {
				Queue::drop( $job['id'], $token, $reason, $now );
				continue;
			}
			try {
				$ticket          = Ticket::build( $order );
				$ticket['marks'] = self::marks( $order, $job );
			} catch ( \Throwable $error ) {
				wc_get_logger()->error( sprintf( 'Ticket for order %d could not be built: %s', $job['order_id'], $error->getMessage() ), array( 'source' => 'order-print-station' ) );
				Queue::finish( $job['id'], $token, false, 'ticket_error', $now );
				continue;
			}
			return array(
				'job'    => self::view( $job ),
				'token'  => $token,
				'ticket' => $ticket,
			);
		}
		return array(
			'job'    => null,
			'token'  => '',
			'ticket' => null,
		);
	}

	private static function is_cancelled( \WC_Order $order ): bool {
		return $order->has_status( array( 'cancelled', 'refunded', 'failed' ) );
	}

	/**
	 * Why a queued job should not reach the paper anymore, or ''.
	 *
	 * @param mixed $order What wc_get_order() found.
	 */
	private static function not_printable( $order, array $job ): string {
		if ( ! $order instanceof \WC_Order || $order->has_status( 'trash' ) ) {
			return 'order_missing';
		}
		// Someone who presses Print on a cancelled order wants the paper.
		return 'auto' === $job['source'] && self::is_cancelled( $order ) ? 'order_cancelled' : '';
	}

	private static function marks( \WC_Order $order, array $job ): array {
		$marks = array();
		if ( self::is_cancelled( $order ) ) {
			$marks[] = __( 'ORDER CANCELLED', 'order-print-station' );
		}
		if ( 'reprint' === $job['source'] ) {
			$marks[] = __( 'REPRINT', 'order-print-station' );
		}
		if ( $job['maybe_printed'] ) {
			$marks[] = __( 'POSSIBLE DUPLICATE', 'order-print-station' );
		}
		return $marks;
	}

	public static function finish( \WP_REST_Request $request ) {
		$state = Queue::finish( (int) $request['id'], $request['token'], $request['ok'], $request['error_code'], Clock::now() );
		if ( null === $state ) {
			return new \WP_Error( 'opstation_stale', __( 'This print job is no longer yours.', 'order-print-station' ), array( 'status' => 409 ) );
		}
		return array( 'state' => $state );
	}

	public static function wait_tap( \WP_REST_Request $request ): array {
		return array( 'ok' => Queue::wait_tap( (int) $request['id'], Clock::now() ) );
	}

	public static function retry( \WP_REST_Request $request ): array {
		return array( 'ok' => Queue::retry( (int) $request['id'], Clock::now() ) );
	}

	public static function dismiss( \WP_REST_Request $request ): array {
		return array( 'ok' => Queue::dismiss( (int) $request['id'], 'skipped', Clock::now() ) );
	}

	public static function dismiss_old(): array {
		return array( 'count' => Queue::dismiss_old( Clock::now() ) );
	}

	public static function print_order( \WP_REST_Request $request ) {
		$order = wc_get_order( (int) $request['id'] );
		if ( ! $order instanceof \WC_Order ) {
			return new \WP_Error( 'opstation_no_order', __( 'Order not found.', 'order-print-station' ), array( 'status' => 404 ) );
		}
		$now = Clock::now();
		try {
			$job = Queue::enqueue( $order->get_id(), 'manual', $now );
		} catch ( \RuntimeException $error ) {
			return new \WP_Error( 'opstation_queue_failed', $error->getMessage(), array( 'status' => 500 ) );
		}
		return array(
			'job'            => self::view( $job ),
			'station_active' => (bool) Station::active( $now ),
		);
	}

	public static function settings( \WP_REST_Request $request ): array {
		$changes = array_intersect_key( $request->get_params(), array_flip( array( 'auto', 'statuses', 'email_alert' ) ) );
		return $changes ? Settings::update( $changes, Clock::now() ) : Settings::get();
	}
}
