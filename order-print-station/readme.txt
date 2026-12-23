=== Order Print Station for WooCommerce ===
Contributors: flavioricardo
Tags: woocommerce, thermal printer, receipt, order printing, kitchen
Requires at least: 7.1
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 0.1.0
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Print new WooCommerce orders on the thermal printer you already have, straight from the browser. No account, no cloud service.

== Description ==

You open the Print Station page in wp-admin, on the phone, tablet or computer that sits next to your printer, turn on automatic printing and press Start. From then on, new orders come out on paper while the page stays open.

It is made for small shops, restaurants and kitchens with a 58 mm or 80 mm receipt printer. Everything is free: there is no Pro version and no account to create.

**Before you install:** you need Chrome or Edge on the device next to the printer, and a site with HTTPS. On an iPhone or iPad only the system print window works, with one tap per order. Bluetooth, USB and RawBT are experimental, so run the test print first.

= What you get =

* A queue on the server. If the printer runs out of battery or the internet drops, orders wait and print later.
* Three attempts per order. After that the row says NOT PRINTED in red, with a sound, until somebody deals with it.
* A ticket that may have come out twice says POSSIBLE DUPLICATE on the paper, so the kitchen does not cook it twice.
* One device prints at a time. A second one has to take over on purpose.
* An e-mail when orders are waiting and no Print Station is open. You can turn it off.
* A Print button on every order, for a first copy or a reprint.
* A test print that asks what came out of the printer and suggests what to change.
* Works with block checkout and with WooCommerce's order tables (HPOS).

= Ways to print =

Each device remembers its own.

* **Bluetooth (experimental).** For printers with Bluetooth Low Energy, in Chrome or Edge. Prints by itself.
* **USB or serial port (experimental).** For USB printers that show up as a serial port, and Bluetooth printers paired with Windows, in Chrome or Edge on a computer. Prints by itself.
* **RawBT app (experimental).** For any Bluetooth printer on Android, through a separate free app. One tap per order.
* **System print window.** For printers installed on the device. One tap per order. This is the only way that works on an iPhone or iPad.

"Experimental" means that it passes our automated tests with a simulated printer, but we have not confirmed it on paper yet. Printers vary a lot, so run the test print before you count on it.

= What it cannot do =

* The page has to stay open. If you close it, orders wait in the queue until someone opens it again.
* The browser knows that the data left for the printer, not that paper came out. That is why the page says "Sent to printer" and never "Printed".
* Chrome asks you to pick the Bluetooth printer again every time the page is reloaded.
* Many cheap portable printers only have classic Bluetooth, which browsers cannot reach. On Android, use RawBT. On Windows, pair the printer and use the serial port.
* Bluetooth and serial printing need HTTPS.
* Text mode prints without accents. Image mode prints any alphabet, more slowly.

= Source code =

The page script, `assets/station.js`, is built from the files in `src/` and is not minified. The build tool and the tests are in the [public repository](https://github.com/flavioricardo/order-print-station): run `npm ci` and `npm run build`.

It includes [ReceiptPrinterEncoder](https://github.com/NielsLeenheer/ReceiptPrinterEncoder) by Niels Leenheer, under the MIT license.

== Privacy ==

The plugin sends nothing to its author or to any outside service. Order data goes from your site to the browser of a logged in user who can edit orders, and from there to the printer. If you choose RawBT, the ticket is handed to that app on the same device.

Its own table keeps the order number, the state of each print, times, attempts and an error code. It holds no names, phones or addresses. Finished rows are deleted after 30 days.

The warning e-mail goes to whoever receives WooCommerce's New order e-mail, sent by your own site. It says how many orders are waiting, without customer data.

== Installation ==

1. Install and activate the plugin. WooCommerce must be active.
2. On the device next to the printer, open WooCommerce > Print Station.
3. Choose how that device prints, then press Test print and answer what came out.
4. Turn on "Print new orders automatically". Orders paid before that are left alone.
5. Press Start and leave the page open.

== Screenshots ==

1. The Print Station with a printer connected. Orders print by themselves, and any of them can be printed again.
2. The ticket, on 58 mm paper.
3. An order that did not print stays on top, in red, until somebody deals with it.
4. Each device chooses how it prints.
5. The test print asks what came out and suggests what to change.
6. The Print ticket button on the order screen.

== Frequently Asked Questions ==

= Which orders print automatically? =

Orders that reach the Processing status, once each. An order placed before you turned automatic printing on prints too if it is paid afterwards, up to 30 days after it was placed. You can add orders on hold, such as bank transfers that are not paid yet.

= Where is the Print button? =

On the order screen, and in the Actions column of the order list. WooCommerce hides that column at first: turn it on under Screen Options.

= Nothing comes out. What now? =

Press Test print and answer "Nothing". The page lists the likely causes for the way of printing you chose. If that does not solve it, press Copy diagnosis and paste the text in the support forum. It has no customer data and no site address.

= Can I change what is on the ticket? =

Developers can, with the `order_print_station_ticket` filter, which receives the ticket data and the order. It takes plain text only.

= What happens when I delete the plugin? =

Its table and settings are removed. Your orders are not touched.

== Changelog ==

= 0.1.0 =
* First version.
