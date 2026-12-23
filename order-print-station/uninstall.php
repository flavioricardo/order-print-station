<?php
/**
 * Removes the queue and every option. Orders are never touched.
 *
 * @package OrderPrintStation
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

function opstation_uninstall_site(): void {
	global $wpdb;
	// phpcs:ignore WordPress.DB.DirectDatabaseQuery
	$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $wpdb->prefix . 'opstation_jobs' ) );
	foreach ( array( 'opstation_settings', 'opstation_station', 'opstation_seen', 'opstation_last_catch_up', 'opstation_unpaid', 'opstation_last_email', 'opstation_db_version' ) as $opstation_option ) {
		delete_option( $opstation_option );
	}
}

if ( is_multisite() ) {
	foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $opstation_site ) {
		switch_to_blog( $opstation_site );
		opstation_uninstall_site();
		restore_current_blog();
	}
} else {
	opstation_uninstall_site();
}
