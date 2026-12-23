<?php
/**
 * The print queue: one row per ticket to print. No customer data lives here.
 *
 * Every change of state is a conditional UPDATE, so two devices can never hold
 * the same job.
 *
 * @package OrderPrintStation
 */

namespace OrderPrintStation;

defined( 'ABSPATH' ) || exit;

// The queue is live state shared between devices: it must be read from the
// table every time, never from a cache.
// phpcs:disable WordPress.DB.DirectDatabaseQuery

final class Queue {

	const DB_VERSION   = '1';
	const LEASE        = 60;
	const MAX_ATTEMPTS = 3;
	const OLD_AFTER    = 1800;
	const KEEP         = 30 * DAY_IN_SECONDS;

	/** Failures from before the first byte: nothing can be on paper. */
	const NOTHING_SENT = array( 'not_connected', 'no_service', 'cancelled', 'unsupported', 'tap_expired', 'ticket_error' );

	/** Left the queue because of its order. If the order comes back, so does the job. */
	const GONE = "state = 'dismissed' AND error_code IN ('order_cancelled','order_missing')";

	private static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'opstation_jobs';
	}

	public static function install(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$table   = self::table();
		$charset = $wpdb->get_charset_collate();
		dbDelta(
			"CREATE TABLE {$table} (
  id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  order_id bigint(20) unsigned NOT NULL,
  auto_key bigint(20) unsigned DEFAULT NULL,
  source varchar(10) NOT NULL,
  state varchar(10) NOT NULL,
  attempts tinyint(3) unsigned NOT NULL DEFAULT 0,
  maybe_printed tinyint(1) unsigned NOT NULL DEFAULT 0,
  error_code varchar(40) NOT NULL DEFAULT '',
  station_id varchar(36) NOT NULL DEFAULT '',
  lease_token varchar(36) NOT NULL DEFAULT '',
  lease_until bigint(20) unsigned NOT NULL DEFAULT 0,
  created_at bigint(20) unsigned NOT NULL,
  updated_at bigint(20) unsigned NOT NULL,
  sent_at bigint(20) unsigned DEFAULT NULL,
  PRIMARY KEY  (id),
  UNIQUE KEY auto_key (auto_key),
  KEY state (state),
  KEY order_id (order_id)
) {$charset};"
		);
		update_option( 'opstation_db_version', self::DB_VERSION );
	}

	public static function maybe_install(): void {
		if ( self::DB_VERSION !== get_option( 'opstation_db_version' ) ) {
			self::install();
		}
	}

	/** Sites copied or moved by hand can arrive with our options and without our table. */
	public static function repair(): void {
		global $wpdb;
		if ( ! $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( self::table() ) ) ) ) {
			self::install();
			delete_option( 'opstation_last_catch_up' );
		}
	}

	/** Casts a row and drops what only the claimer may know. */
	private static function job( array $row ): array {
		return array(
			'id'            => (int) $row['id'],
			'order_id'      => (int) $row['order_id'],
			'source'        => $row['source'],
			'state'         => $row['state'],
			'attempts'      => (int) $row['attempts'],
			'maybe_printed' => (int) $row['maybe_printed'],
			'error_code'    => $row['error_code'],
			'created_at'    => (int) $row['created_at'],
			'updated_at'    => (int) $row['updated_at'],
			'sent_at'       => null === $row['sent_at'] ? null : (int) $row['sent_at'],
		);
	}

	private static function row( int $id ): ?array {
		global $wpdb;
		return $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', self::table(), $id ), ARRAY_A );
	}

	public static function get( int $id ): ?array {
		$row = self::row( $id );
		return $row ? self::job( $row ) : null;
	}

	public static function has_job( int $order_id ): bool {
		global $wpdb;
		return (bool) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE order_id = %d LIMIT 1', self::table(), $order_id ) );
	}

	/**
	 * Keeps the orders that should enter the queue: never did, or left it only because they were cancelled.
	 *
	 * @param int[] $order_ids
	 * @return int[]
	 */
	public static function without_job( array $order_ids ): array {
		global $wpdb;
		$ids = array_map( 'intval', $order_ids );
		if ( ! $ids ) {
			return array();
		}
		$marks = implode( ',', array_fill( 0, count( $ids ), '%d' ) );
		// phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- $marks is a list of %d, GONE a constant.
		$known = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT order_id FROM %i WHERE order_id IN ({$marks}) AND NOT ( " . self::GONE . ' )', array_merge( array( self::table() ), $ids ) ) );
		return array_values( array_diff( $ids, array_map( 'intval', $known ) ) );
	}

	/**
	 * Adds an order to the queue.
	 *
	 * @param string $source 'auto' enters once per order, ever. 'manual' always leaves the order queued.
	 * @return array|null The job, or null when an automatic order already has one.
	 * @throws \RuntimeException When the database refuses the row.
	 */
	public static function enqueue( int $order_id, string $source, int $now ): ?array {
		global $wpdb;
		$auto = 'auto' === $source;

		if ( $auto && ! self::without_job( array( $order_id ) ) ) {
			return null;
		}
		if ( $auto ) {
			// phpcs:ignore WordPress.DB.PreparedSQL.NotPrepared -- GONE is a constant.
			$back = $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'waiting', error_code = '', attempts = 0, lease_token = '', created_at = %d, updated_at = %d WHERE auto_key = %d AND " . self::GONE, self::table(), $now, $now, $order_id ) );
			if ( $back ) {
				return self::get( (int) $wpdb->get_var( $wpdb->prepare( 'SELECT id FROM %i WHERE auto_key = %d', self::table(), $order_id ) ) );
			}
		}
		$doubtful = 0;
		if ( ! $auto ) {
			$last = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM %i WHERE order_id = %d AND state <> 'dismissed' ORDER BY id DESC LIMIT 1", self::table(), $order_id ), ARRAY_A );
			if ( $last && 'failed' === $last['state'] ) {
				self::retry( (int) $last['id'], $now );
				return self::get( (int) $last['id'] );
			}
			if ( $last && 'sent' !== $last['state'] ) {
				return self::job( $last );
			}
			$source = $last ? 'reprint' : 'manual';
			if ( ! $last ) {
				$doubtful = (int) $wpdb->get_var( $wpdb->prepare( 'SELECT MAX(maybe_printed) FROM %i WHERE order_id = %d', self::table(), $order_id ) );
			}
		}

		$quiet = $wpdb->suppress_errors();
		$added = $wpdb->insert(
			self::table(),
			array(
				'order_id'      => $order_id,
				'auto_key'      => $auto ? $order_id : null,
				'source'        => $source,
				'state'         => 'waiting',
				'maybe_printed' => $doubtful,
				'created_at'    => $now,
				'updated_at'    => $now,
			)
		);
		$error = $wpdb->last_error;
		$id    = (int) $wpdb->insert_id;
		// Two requests for the same order at once: the unique key lets one in.
		$lost = ! $added && $auto && self::has_job( $order_id );
		$wpdb->suppress_errors( $quiet );

		if ( $lost ) {
			return null;
		}
		if ( ! $added ) {
			throw new \RuntimeException( esc_html( 'Could not add the order to the print queue: ' . $error ) );
		}
		return self::get( $id );
	}

	/**
	 * Reserves the oldest job that may print now, or one given job.
	 *
	 * @param array $opts job_id, include_old (default false), include_tap (default false).
	 * @return array|null The job plus its secret token.
	 */
	public static function claim( string $station_id, int $now, array $opts = array() ): ?array {
		global $wpdb;
		$job_id = (int) ( $opts['job_id'] ?? 0 );
		$tap    = empty( $opts['include_tap'] ) ? 'retrying' : 'needs_tap';
		$since  = empty( $opts['include_old'] ) && ! $job_id ? $now - self::OLD_AFTER : 0;

		for ( $try = 0; $try < 5; $try++ ) {
			$row = $wpdb->get_row(
				$wpdb->prepare(
					"SELECT * FROM %i WHERE state IN ('waiting','retrying',%s) AND created_at >= %d AND ( %d = 0 OR id = %d ) ORDER BY id ASC LIMIT 1",
					self::table(),
					$tap,
					$since,
					$job_id,
					$job_id
				),
				ARRAY_A
			);
			if ( ! $row ) {
				return null;
			}
			$token = wp_generate_uuid4();
			$won   = $wpdb->query(
				$wpdb->prepare(
					"UPDATE %i SET state = 'sending', attempts = attempts + 1, station_id = %s, lease_token = %s, lease_until = %d, updated_at = %d WHERE id = %d AND state = %s AND attempts = %d",
					self::table(),
					$station_id,
					$token,
					$now + self::LEASE,
					$now,
					$row['id'],
					$row['state'],
					$row['attempts']
				)
			);
			if ( 1 === $won ) {
				return self::get( (int) $row['id'] ) + array( 'token' => $token );
			}
		}
		return null;
	}

	/** Keeps a claim alive while a long ticket is still being sent. */
	public static function renew( int $id, string $token, int $now ): bool {
		global $wpdb;
		$wpdb->query( $wpdb->prepare( "UPDATE %i SET lease_until = %d WHERE id = %d AND lease_token = %s AND state = 'sending'", self::table(), $now + self::LEASE, $id, $token ) );
		$row = self::row( $id );
		return $row && 'sending' === $row['state'] && hash_equals( $row['lease_token'], $token );
	}

	/**
	 * Records how sending went. A late result still counts while nobody claimed
	 * the job again: the paper is already out.
	 *
	 * @return string|null The new state, or null when the token is no longer valid.
	 */
	public static function finish( int $id, string $token, bool $ok, string $error, int $now ): ?string {
		global $wpdb;
		$row = self::row( $id );
		if ( ! $row || '' === $token || ! hash_equals( $row['lease_token'], $token ) || ! in_array( $row['state'], array( 'sending', 'retrying', 'failed', 'sent' ), true ) ) {
			return null;
		}
		if ( 'sent' === $row['state'] || ( ! $ok && 'sending' !== $row['state'] ) ) {
			return $row['state'];
		}
		if ( $ok ) {
			$state = 'sent';
			$won   = $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'sent', error_code = '', sent_at = %d, updated_at = %d WHERE id = %d AND lease_token = %s AND state = %s", self::table(), $now, $now, $id, $token, $row['state'] ) );
		} else {
			$state = self::after_failure( $row );
			$maybe = $row['maybe_printed'] || ! in_array( $error, self::NOTHING_SENT, true ) ? 1 : 0;
			$won   = $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = %s, maybe_printed = %d, error_code = %s, updated_at = %d WHERE id = %d AND lease_token = %s AND state = 'sending'", self::table(), $state, $maybe, substr( $error, 0, 40 ), $now, $id, $token ) );
		}
		return 1 === $won ? $state : null;
	}

	private static function after_failure( array $row ): string {
		return (int) $row['attempts'] >= self::MAX_ATTEMPTS ? 'failed' : 'retrying';
	}

	/** Takes back jobs whose station went silent while sending. */
	public static function expire( int $now ): int {
		global $wpdb;
		$count = 0;
		$rows  = (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM %i WHERE state = 'sending' AND lease_until <= %d", self::table(), $now ), ARRAY_A );
		foreach ( $rows as $row ) {
			$count += (int) $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = %s, maybe_printed = 1, error_code = 'station_lost', updated_at = %d WHERE id = %d AND lease_token = %s AND state = 'sending' AND lease_until <= %d", self::table(), self::after_failure( $row ), $now, $row['id'], $row['lease_token'], $now ) );
		}
		return $count;
	}

	/** Parks a job until someone taps Print, for methods that need a touch. */
	public static function wait_tap( int $id, int $now ): bool {
		global $wpdb;
		return 1 === $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'needs_tap', updated_at = %d WHERE id = %d AND state IN ('waiting','retrying')", self::table(), $now, $id ) );
	}

	/** Gives a failed job three new attempts. The possible duplicate mark stays. */
	public static function retry( int $id, int $now ): bool {
		global $wpdb;
		return 1 === $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'waiting', attempts = 0, lease_token = '', created_at = %d, updated_at = %d WHERE id = %d AND state = 'failed'", self::table(), $now, $now, $id ) );
	}

	public static function dismiss( int $id, string $reason, int $now ): bool {
		global $wpdb;
		return 1 === $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'dismissed', error_code = %s, updated_at = %d WHERE id = %d AND state IN ('waiting','retrying','needs_tap','failed')", self::table(), $reason, $now, $id ) );
	}

	/** Skips a job its claimer found should not print. */
	public static function drop( int $id, string $token, string $reason, int $now ): bool {
		global $wpdb;
		return 1 === $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'dismissed', error_code = %s, updated_at = %d WHERE id = %d AND lease_token = %s AND state = 'sending'", self::table(), $reason, $now, $id, $token ) );
	}

	/** Skips everything that waited too long to print without asking. */
	public static function dismiss_old( int $now ): int {
		global $wpdb;
		return (int) $wpdb->query( $wpdb->prepare( "UPDATE %i SET state = 'dismissed', error_code = 'skipped', updated_at = %d WHERE state IN ('waiting','retrying') AND created_at < %d", self::table(), $now, $now - self::OLD_AFTER ) );
	}

	public static function is_old( array $job, int $now ): bool {
		return $job['created_at'] < $now - self::OLD_AFTER;
	}

	public static function count_old( int $now ): int {
		global $wpdb;
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE state IN ('waiting','retrying') AND created_at < %d", self::table(), $now - self::OLD_AFTER ) );
	}

	/** When the oldest unprinted job entered, or null when nothing waits. */
	public static function oldest_waiting(): ?int {
		global $wpdb;
		$at = $wpdb->get_var( $wpdb->prepare( "SELECT MIN(created_at) FROM %i WHERE state IN ('waiting','retrying','needs_tap','failed')", self::table() ) );
		return null === $at ? null : (int) $at;
	}

	public static function count_waiting(): int {
		global $wpdb;
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE state IN ('waiting','retrying','needs_tap','failed')", self::table() ) );
	}

	/** Unfinished jobs, plus those finished in the last 24 hours. Newest first. */
	public static function visible( int $now ): array {
		global $wpdb;
		$rows = (array) $wpdb->get_results( $wpdb->prepare( "SELECT * FROM %i WHERE state NOT IN ('sent','dismissed') OR updated_at >= %d ORDER BY CASE WHEN state IN ('sent','dismissed') THEN 1 ELSE 0 END, id DESC LIMIT 50", self::table(), $now - DAY_IN_SECONDS ), ARRAY_A );
		$jobs = array_map( array( self::class, 'job' ), $rows );
		usort(
			$jobs,
			static function ( $a, $b ) {
				return $b['id'] - $a['id'];
			}
		);
		return $jobs;
	}

	public static function cleanup( int $now ): int {
		global $wpdb;
		return (int) $wpdb->query( $wpdb->prepare( "DELETE FROM %i WHERE state IN ('sent','dismissed') AND updated_at < %d", self::table(), $now - self::KEEP ) );
	}
}
