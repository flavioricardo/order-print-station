#!/usr/bin/env bash
# Ten processes claim twenty jobs at once on MySQL, the database shops use.
# Playground runs on SQLite, so only this proves that no order prints twice.
# Needs php with mysqli, curl and an empty database in DB_HOST, DB_NAME, DB_USER, DB_PASS.
set -euo pipefail

repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
curl -fsSL -o "$work/wp-cli.phar" https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar
wp() { php -d memory_limit=512M "$work/wp-cli.phar" --path="$work/site" --allow-root "$@"; }

wp core download --quiet
wp config create --dbhost="$DB_HOST" --dbname="$DB_NAME" --dbuser="$DB_USER" --dbpass="$DB_PASS" --quiet
wp core install --url=http://race.test --title=Race --admin_user=admin --admin_password=password --admin_email=admin@race.test --skip-email
wp plugin install woocommerce
cp -r "$repo/order-print-station" "$work/site/wp-content/plugins/"
# Both at once: the first admin load after WooCommerce alone is activated ends early, in silence.
wp plugin activate woocommerce order-print-station
wp plugin is-active order-print-station || { echo 'FAIL: the plugin did not stay active'; exit 1; }

cat > "$work/claim.php" <<'PHP'
<?php
// Everybody loads WordPress first and then starts in the same instant.
touch( getenv( 'GATE' ) . '/ready-' . getmypid() );
while ( ! file_exists( getenv( 'GATE' ) . '/go' ) ) {
	usleep( 200 );
}
while ( $job = OrderPrintStation\Queue::claim( 'race-' . getmypid(), time() ) ) {
	echo 'claim ', getmypid(), ' ', $job['id'], "\n";
}
PHP

for round in 1 2 3 4 5; do
	wp eval 'global $wpdb; $wpdb->query( "DELETE FROM {$wpdb->prefix}opstation_jobs" ); for ( $i = 1; $i <= 20; $i++ ) { OrderPrintStation\Queue::enqueue( $i, "auto", time() ); }'
	GATE="$work/gate-$round"; export GATE; mkdir "$GATE"
	pids=()
	for n in $(seq 10); do
		wp eval-file "$work/claim.php" > "$work/claims-$round-$n" &
		pids+=($!)
	done
	for _ in $(seq 180); do
		[ "$(find "$GATE" -name 'ready-*' | wc -l)" -eq 10 ] && break
		sleep 1
	done
	touch "$GATE/go"
	for pid in "${pids[@]}"; do wait "$pid"; done

	claims=$(cat "$work"/claims-"$round"-* | grep '^claim ')
	total=$(wc -l <<< "$claims")
	different=$(awk '{print $3}' <<< "$claims" | sort -u | wc -l)
	processes=$(awk '{print $2}' <<< "$claims" | sort -u | wc -l)
	left=$(wp eval 'echo OrderPrintStation\Queue::count_waiting();')
	echo "round $round: $total claims, $different different jobs, $left left, $processes processes got some"
	if [ "$total" -ne 20 ] || [ "$different" -ne 20 ] || [ "$left" -ne 0 ]; then
		echo "FAIL: every job must be claimed exactly once"
		exit 1
	fi
	if [ "$processes" -lt 2 ]; then
		echo "FAIL: only one process claimed, so nothing raced"
		exit 1
	fi
done
echo "PASS"
