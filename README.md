# Order Print Station for WooCommerce

Prints WooCommerce orders on the thermal printer a store already has, straight from the browser. No account, no cloud service.

The plugin lives in `order-print-station/`. Everything else is tests, tools and docs.

```
npm ci
npm test              # PHP and JS unit tests, no PHP install needed
npm run test:e2e      # real WordPress and WooCommerce on Playground, needs Chrome
npm run e2e:serve     # keep that WordPress up, then: E2E_BASE=http://127.0.0.1:9442 npm run test:e2e -- queue
```
