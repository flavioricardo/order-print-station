<?php
/**
 * Current time, replaceable in tests.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Clock {

	/** Unix seconds. */
	public static function now(): int {
		return (int) apply_filters( 'opstation_now', time() );
	}
}
