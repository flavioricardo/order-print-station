<?php
/**
 * Store-wide settings. What belongs to one device lives in that browser.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

final class Settings {

	const OPTION   = 'opstation_settings';
	const STATUSES = array( 'processing', 'on-hold' );

	/** @return array{auto: bool, statuses: string[], email_alert: bool, auto_since: int, status_since: array<string, int>} */
	public static function get(): array {
		$defaults = array(
			'auto'         => false,
			'statuses'     => array( 'processing' ),
			'email_alert'  => true,
			'auto_since'   => 0,
			'status_since' => array(),
		);
		return array_intersect_key( array_replace( $defaults, (array) get_option( self::OPTION, array() ) ), $defaults );
	}

	/** Changes only the given keys and returns every setting. */
	public static function update( array $changes, int $now ): array {
		$settings = self::get();
		if ( isset( $changes['auto'] ) ) {
			$auto = (bool) $changes['auto'];
			// Orders paid before this moment never print by themselves.
			if ( $auto && ! $settings['auto'] ) {
				$settings['auto_since']   = $now;
				$settings['status_since'] = array();
				Intake::remember_unpaid( $now );
			}
			$settings['auto'] = $auto;
		}
		if ( isset( $changes['statuses'] ) ) {
			$statuses = array_values( array_intersect( self::STATUSES, (array) $changes['statuses'] ) );
			if ( $statuses ) {
				foreach ( array_diff( $statuses, $settings['statuses'] ) as $added ) {
					$settings['status_since'][ $added ] = $now;
				}
				$settings['statuses'] = $statuses;
			}
		}
		if ( isset( $changes['email_alert'] ) ) {
			$settings['email_alert'] = (bool) $changes['email_alert'];
		}
		update_option( self::OPTION, $settings );
		return $settings;
	}
}
