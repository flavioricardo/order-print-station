<?php
// Minimal test runner: no framework, every assertion prints only on failure.
error_reporting( E_ALL );
ini_set( 'display_errors', '1' );

define( 'ABSPATH', '/tmp/' );
define( 'DAY_IN_SECONDS', 86400 );
define( 'HOUR_IN_SECONDS', 3600 );
define( 'MINUTE_IN_SECONDS', 60 );
$GLOBALS['t_pass'] = 0;
$GLOBALS['t_fail'] = 0;

// WordPress stand-ins for the few core helpers the pure methods call.
function apply_filters( $hook, $value ) {
	return $value;
}
function wp_strip_all_tags( $text ) {
	return trim( strip_tags( preg_replace( '@<(script|style)[^>]*?>.*?</\\1>@si', '', $text ) ) );
}

function t_eq( $expected, $actual, string $label ): void {
	if ( $expected === $actual ) {
		$GLOBALS['t_pass']++;
		return;
	}
	$GLOBALS['t_fail']++;
	echo "FAIL {$label}\n  expected: " . var_export( $expected, true ) . "\n  actual:   " . var_export( $actual, true ) . "\n";
}

foreach ( glob( dirname( __DIR__, 2 ) . '/order-print-station/includes/class-*.php' ) as $file ) {
	require_once $file;
}
foreach ( glob( __DIR__ . '/test-*.php' ) as $test ) {
	require $test;
}

echo 'PHP ' . PHP_VERSION . ": {$GLOBALS['t_pass']} passed, {$GLOBALS['t_fail']} failed\n";
exit( $GLOBALS['t_fail'] > 0 ? 1 : 0 );
