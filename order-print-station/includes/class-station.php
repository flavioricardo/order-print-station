<?php
/**
 * Which browser tab prints for this store. Only one does at a time.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Station {

	const OPTION = 'opstation_station';

	/**
	 * Last sign of life, apart from who owns the queue. Written together, a poll
	 * from the old station could undo a takeover and leave both stopped.
	 */
	const SEEN = 'opstation_seen';

	/** A station polls every 10 s. Silent for this long, it is gone. */
	const ACTIVE_FOR = 90;

	/** The station that owns the queue, even if it went silent. */
	private static function current(): ?array {
		$station = get_option( self::OPTION );
		if ( ! is_array( $station ) || ! isset( $station['id'], $station['device_id'], $station['name'], $station['seen_at'] ) ) {
			return null;
		}
		$seen = get_option( self::SEEN );
		if ( isset( $seen['id'], $seen['at'] ) && $seen['id'] === $station['id'] ) {
			$station['seen_at'] = max( $station['seen_at'], $seen['at'] );
		}
		return $station;
	}

	/** The station that is printing now. */
	public static function active( int $now ): ?array {
		$station = self::current();
		return $station && $now - $station['seen_at'] <= self::ACTIVE_FOR ? $station : null;
	}

	/**
	 * Makes a tab the station. Another device must confirm it wants to take
	 * over; a new tab on the same device does not.
	 *
	 * @return array{ok: bool, current: ?array}
	 */
	public static function start( string $id, string $device_id, string $name, bool $takeover, int $now ): array {
		$active = self::active( $now );
		if ( $active && ! $takeover && $active['device_id'] !== $device_id ) {
			return array(
				'ok'      => false,
				'current' => $active,
			);
		}
		$station = array(
			'id'        => $id,
			'device_id' => $device_id,
			'name'      => $name,
			'seen_at'   => $now,
		);
		update_option( self::OPTION, $station, false );
		return array(
			'ok'      => true,
			'current' => $station,
		);
	}

	public static function owns( string $id ): bool {
		$station = self::current();
		return $station && $station['id'] === $id;
	}

	public static function touch( string $id, int $now ): void {
		if ( self::owns( $id ) ) {
			update_option(
				self::SEEN,
				array(
					'id' => $id,
					'at' => $now,
				),
				false
			);
		}
	}
}
