# Order Print Station Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** plugin grátis de WooCommerce que imprime o pedido na térmica da loja, direto do navegador, a partir de uma Estação aberta no wp-admin.

**Architecture:** o PHP guarda uma fila em tabela própria, monta a comanda como dados e expõe rotas REST. A Estação (JavaScript sem framework) consulta a fila, reserva um trabalho por vez, desenha a comanda (texto, imagem ou HTML) e envia por um transporte (Bluetooth, serial, RawBT ou janela do sistema). O servidor decide estado e repetição; o navegador só imprime e informa.

**Tech Stack:** PHP 7.4+, WordPress, WooCommerce, módulos ES empacotados com esbuild, `@point-of-sale/receipt-printer-encoder` 4.0.1, `node --test`, `@php-wasm/node`, `@wp-playground/cli`, `playwright` com `channel: 'chrome'`.

**Spec:** `docs/superpowers/specs/2026-12-22-order-print-station-design.md`

## Global Constraints

- Requires at least: WordPress 7.1, WooCommerce 11.3, PHP 7.4. Testado até 7.2 e 11.4. Cabeçalho `Requires Plugins: woocommerce`.
- GPL-2.0-or-later. Inglês como base, pt-BR traduzido. Text domain `order-print-station`.
- Prefixo: namespace PHP `OrderPrintStation`, opções e hooks internos `opstation_`, REST `order-print-station/v1`, tabela `{$wpdb->prefix}opstation_jobs`.
- Sem conta, telemetria, serviço externo ou versão Pro. Nada sai do site, fora o e-mail de aviso.
- A tabela nunca guarda nome, telefone ou endereço.
- A interface diz "Sent to printer", nunca "Printed".
- Falha do plugin nunca interrompe o checkout.
- Permissão de tudo: `edit_shop_orders`. Respostas REST com `Cache-Control: no-store`.
- Consulta a cada 10 s; reserva de 60 s; 3 tentativas; fila antiga acima de 30 min pergunta; aviso após 5 min; e-mail no máximo 1 por hora; limpeza em 30 dias.
- Só vira "testado" no readme o que passou em papel (Task 12).
- Commits com autoria pessoal, conforme o CLAUDE.md global. Nenhum dado de lojista do Cardápio Zap entra no repo.

## Review Focus

1. Pedido cancelado, reembolsado ou apagado enquanto esperava na fila: não imprime e a tela diz por quê. (Task 5)
2. A comanda saiu, mas a internet caiu antes de o servidor saber: o resultado é reenviado e não sai segunda via. (Tasks 2 e 9)
3. Duas abas da Estação no mesmo aparelho: só a última imprime. (Tasks 5 e 9)
4. Item com nome enorme, emoji ou alfabeto não latino: nenhuma linha estoura a largura, e a estação sugere o modo imagem. (Tasks 7 e 9)
5. WooCommerce desativado com o plugin ativo: o site abre sem erro fatal. (Task 1)

## Decisões deste plano

O spec deixou em aberto; valem salvo correção do Flávio.

- **Estado extra `dismissed` ("Skipped")**: para dispensar fila antiga, trabalho falhado ou pedido cancelado.
- **Automático só para pedido criado há menos de 30 dias.** Os trabalhos são apagados em 30 dias; sem esse limite, um pedido antigo que voltasse a `processing` sairia de novo. O botão Print vale sempre.
- **Pedido que já tem trabalho na fila não entra pelo automático**, mesmo que o trabalho tenha sido manual.
- **Estação ativa = vista há menos de 90 s**, com o relógio da consulta num Web Worker, porque o Chrome atrasa temporizador de aba em segundo plano.
- **A consulta renova a reserva de 60 s** do trabalho em envio, para comanda longa em modo imagem não vencer no meio.
- **"My printer is not listed"** no Bluetooth abre o seletor com todos os aparelhos. Impressoras Star ficam fora: não falam ESC/POS.
- **Pedido sem método de entrega** sai sem DELIVERY nem PICKUP.

## File Structure

```
order-print-station/            raiz do repo (hoje só docs/)
  order-print-station/          o plugin, é o que vai no zip
    order-print-station.php     cabeçalho, carga, ativação, compatibilidade HPOS/blocos
    uninstall.php
    readme.txt
    includes/
      class-clock.php           hora atual, substituível em teste
      class-settings.php        opção da loja
      class-queue.php           tabela, reserva, estados. Único arquivo com SQL da fila
      class-intake.php          pedido -> fila (automático e varredura)
      class-ticket.php          WC_Order -> modelo da comanda
      class-station.php         qual estação está ativa
      class-rest.php            rotas
      class-watchdog.php        aviso de estação fechada, e-mail, limpeza
      class-admin.php           página da Estação, botões Print, avisos
    src/                        fonte legível do JS, vai no zip
      text.js  escpos.js  raster.js  html.js
      transports/{index,bluetooth,serial,rawbt,system}.js
      api.js  device.js  controller.js  alarm.js  ticker-worker.js  diagnose.js  ui.js  main.js
    assets/                     station.js e ticker-worker.js gerados, station.css
  languages/                    .po e .mo pt_BR
  tests/unit/   tests/js/   tests/e2e/   tests/mysql/
  tools/                        build.mjs e i18n
```

---

### Task 1: Esqueleto, ambiente de teste e plugin que ativa

**Files:**
- Create: `package.json`, `.gitignore`, `CLAUDE.md`, `STATE.md`, `README.md`, `order-print-station/order-print-station.php`, `order-print-station/includes/class-clock.php`
- Create: `tests/run-unit.mjs`, `tests/unit/run.php`, `tests/e2e/{harness,run}.mjs`, `tests/e2e/mu-plugin.php`, `tests/e2e/suites/boot.mjs`
- Modelo: `D:\fmeira\wordpress\ai-bot-paywall-wordpress\tests` e `\tools`

**Interfaces:**
- Produces (PHP): `Clock::now(): int` = `(int) apply_filters( 'opstation_now', time() )`. Constantes `OPSTATION_VERSION`, `OPSTATION_FILE`.
- Produces (teste): cada `suites/<nome>.mjs` exporta `default async ( ctx ) => void`. `ctx = { t, base, control( name, body ), api( path, body? ), browser, login( context ) }`. `api` autentica como admin com nonce de `admin-ajax.php?action=rest-nonce` e devolve `{ status, body, headers }`.
- Produces (controles do mu-plugin, `/?e2e=<nome>`): `dump`, `reset`, `clock { offset }` (segundos somados pelo filtro `opstation_now`), `order { status, items?, currency?, note?, shipping_method?, created? } -> { id }`, `status { id, status }`, `call { class, method, args }` (chama método estático do plugin), `mails`, `drop-table`, `plugin { slug, active }`.
- Produces (scripts): `npm test` (PHP + JS), `npm run test:e2e -- <suite...>`.

- [ ] **Step 1:** `git init -b main`, configurar a autoria pessoal no repo, commit só de `docs/` como `docs: design and implementation plan`. Rodar a skill `novo-projeto` para regras base, hook e CI. Criar o branch `feat/v1`; o resto do plano acontece nele.
- [ ] **Step 2:** Adaptar o harness do Botfare: blueprint com `installPlugin` do WooCommerce vindo do wordpress.org, permalinks `/%postname%/`, mu-plugin e ativação. `E2E_PHP` escolhe a versão (padrão 8.3).
- [ ] **Step 3: Escrever `suites/boot.mjs`**

```js
const d = await control('dump');
t.eq(d.plugin_active, true, 'plugin ativo');
t.eq(d.hpos_compatible, true, 'declara HPOS (custom_order_tables)');
t.eq(d.blocks_compatible, true, 'declara cart_checkout_blocks');
await control('plugin', { slug: 'woocommerce/woocommerce.php', active: false });
t.eq((await fetch(base)).status, 200, 'site abre sem WooCommerce');
await control('plugin', { slug: 'woocommerce/woocommerce.php', active: true });
t.eq((await control('dump')).debug_log, '', 'nenhum aviso do plugin no debug.log');
```

- [ ] **Step 4:** Rodar `npm run test:e2e -- boot`. Esperado: FAIL, plugin inexistente.
- [ ] **Step 5:** Implementar o arquivo principal. As classes só registram hooks em `plugins_loaded` e se `class_exists( 'WooCommerce' )`. `FeaturesUtil::declare_compatibility` em `before_woocommerce_init`.
- [ ] **Step 6:** Rodar em `E2E_PHP=7.4` e `8.3`. Esperado: PASS nas duas.
- [ ] **Step 7:** Commit `feat: plugin skeleton and test harness`.

---

### Task 2: Fila com reserva atômica

**Files:**
- Create: `order-print-station/includes/class-queue.php`, `tests/e2e/suites/queue.mjs`
- Modify: `order-print-station/order-print-station.php` (instalação da tabela)

**Interfaces:**
- Consumes: `Clock::now()`.
- Produces: `Queue`, tudo estático. `Job = { id, order_id, source, state, attempts, maybe_printed, error_code, created_at, updated_at, sent_at }`, horários em segundos Unix.
  - `install(): void`
  - `enqueue( int $order_id, string $source, int $now ): ?array`, `$source` = `auto` ou `manual`. Lança `\RuntimeException` se o banco falhar
  - `claim( string $station_id, int $now, array $opts = [] ): ?array`, `$opts` = `job_id`, `include_old` (padrão false), `include_tap` (padrão false). Devolve o Job mais `token`
  - `renew( int $id, string $token, int $now ): bool`
  - `finish( int $id, string $token, bool $ok, string $error, int $now ): ?string` (estado novo, ou null se o token não vale)
  - `expire( int $now ): int`, `wait_tap( int $id, int $now ): bool`, `retry( int $id, int $now ): bool`, `dismiss( int $id, string $reason, int $now ): bool`, `dismiss_old( int $now ): int`
  - `visible( int $now ): array` (tudo que não terminou, mais o terminado nas últimas 24 h, até 100, novo primeiro)
  - `oldest_waiting(): ?int`, `count_old( int $now ): int`, `cleanup( int $now ): int`, `has_job( int $order_id ): bool`
- Estados: `waiting`, `sending`, `sent`, `needs_tap`, `retrying`, `failed`, `dismissed`.

Colunas além das do Job: `auto_key BIGINT NULL UNIQUE` (o `order_id` quando `auto`), `station_id`, `lease_token`, `lease_until`. Índices em `state` e `order_id`.

- [ ] **Step 1: Escrever `suites/queue.mjs`** (`q( método, ...args )` usa o controle `call`; `T` = 1.800.000.000)

```js
// entrada
const a = await q('enqueue', 10, 'auto', T);
t.eq([a.state, a.attempts], ['waiting', 0], 'entra esperando');
t.eq(await q('enqueue', 10, 'auto', T), null, 'automático entra uma vez');
t.eq((await q('enqueue', 10, 'manual', T)).id, a.id, 'Print com trabalho ativo devolve o mesmo');

// reserva
const c = await q('claim', 's1', T);
t.eq([c.id, c.state, c.attempts], [a.id, 'sending', 1], 'reserva');
t.eq(await q('claim', 's2', T), null, 'segundo aparelho não pega o mesmo');
t.eq(await q('finish', c.id, 'token-errado', true, '', T), null, 'token errado não conclui');

// vencimento e resultado atrasado (Review Focus 2)
t.eq(await q('expire', T + 59), 0, 'não vence antes de 60 s');
t.eq(await q('renew', c.id, c.token, T + 50), true, 'renova');
t.eq(await q('expire', T + 61), 0, 'renovada não vence em 61 s');
t.eq(await q('expire', T + 111), 1, 'vence 60 s depois da renovação');
t.eq(await q('finish', c.id, c.token, true, '', T + 112), 'sent', 'resultado atrasado vale se ninguém reservou de novo');

// segunda via
t.eq((await q('enqueue', 10, 'manual', T + 200)).source, 'reprint', 'depois de enviado é segunda via');

// três tentativas
await control('reset'); await q('enqueue', 11, 'auto', T);
for (const want of ['retrying', 'retrying', 'failed']) {
  const j = await q('claim', 's1', T);
  t.eq(await q('finish', j.id, j.token, false, 'write_failed', T), want, want);
}
const f = (await q('visible', T))[0];
t.eq([f.maybe_printed, f.error_code], [1, 'write_failed'], 'marca possível duplicata e guarda o erro');
t.eq(await q('retry', f.id, T), true, 'Try again volta à fila');
t.eq((await q('claim', 's1', T)).maybe_printed, 1, 'a marca continua');

// fila antiga e toque
await control('reset'); const old = await q('enqueue', 12, 'auto', T - 1801);
t.eq(await q('count_old', T), 1, 'mais de 30 min é antiga');
t.eq(await q('claim', 's1', T), null, 'antiga não sai sem confirmação');
t.eq((await q('claim', 's1', T, { include_old: true })).id, old.id, 'sai com confirmação');
await control('reset'); const w = await q('enqueue', 13, 'auto', T); await q('wait_tap', w.id, T);
t.eq(await q('claim', 's1', T), null, 'aguardando toque não sai sozinha');
t.eq((await q('claim', 's1', T, { job_id: w.id, include_tap: true })).id, w.id, 'sai com o toque');
```

Mais dois testes: 10 `claim` simultâneos por HTTP sobre 1 trabalho resultam em exatamente 1 reserva; `cleanup` apaga `sent` e `dismissed` de 31 dias e mantém `waiting` de 31 dias e `sent` de 29.

- [ ] **Step 2:** Rodar `npm run test:e2e -- queue`. Esperado: FAIL, classe inexistente.
- [ ] **Step 3: Implementar.** A reserva escolhe o candidato e depois o toma com atualização condicional; só vale se alterou 1 linha. Se perdeu a corrida, tenta o próximo candidato, até 5 vezes. Trabalho em `retrying` também aceita `finish` com o último token.

```sql
UPDATE {jobs} SET state='sending', attempts=attempts+1, station_id=%s, lease_token=%s,
  lease_until=%d, updated_at=%d
WHERE id=%d AND state=%s AND updated_at=%d
```

`finish( false )` e `expire` põem `maybe_printed=1`. `retry` zera `attempts` e mantém `maybe_printed`. `enqueue` manual sobre `failed` chama `retry`. Tabela criada na ativação e em `plugins_loaded` quando `opstation_db_version` difere.

- [ ] **Step 4:** Rodar de novo. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: print queue with atomic claims`.

---

### Task 3: Ajustes da loja e entrada automática

**Files:**
- Create: `includes/class-settings.php`, `includes/class-intake.php`, `tests/e2e/suites/intake.mjs`

**Interfaces:**
- Consumes: `Queue::enqueue`, `Queue::has_job`, `Clock::now`.
- Produces:
  - `Settings::get(): array{auto: bool, statuses: string[], email_alert: bool, auto_since: int}`; padrão `false`, `['processing']`, `true`, `0`
  - `Settings::update( array $changes, int $now ): array`. Ligar `auto` grava `auto_since = $now`. `statuses` aceita só `processing` e `on-hold`, no mínimo um
  - `Intake::register(): void`, `Intake::eligible( \WC_Order $order, int $now ): bool`, `Intake::catch_up( int $now ): int`

- [ ] **Step 1: Escrever `suites/intake.mjs`** cobrindo, um `t.eq` cada:
  - instalação nova, pedido em `processing`: 0 trabalhos;
  - `auto` ligado, pedido vai a `processing`: 1 trabalho `auto`; vai a `completed` e volta: continua 1;
  - pedido criado já em `processing`: 1 trabalho;
  - pedido criado antes de `auto_since` e pago depois: 0;
  - `on-hold`: 0 no padrão, 1 com a opção ligada; depois `processing`: continua 1;
  - pedido com trabalho manual vai a `processing`: continua 1;
  - pedido criado há 31 dias: 0;
  - reembolso (`shop_order_refund`): 0;
  - **checkout real:** `drop-table`, compra pela Store API com pagamento na entrega: resposta 200, pedido em `processing`, erro no log `order-print-station` do WooCommerce;
  - tabela recriada, `catch_up`: o pedido acima entra, 1 trabalho; segunda chamada: 0 novos.
- [ ] **Step 2:** Rodar `npm run test:e2e -- intake`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. Gatilho: `woocommerce_order_status_processing` e `woocommerce_order_status_on-hold`, que cobrem também pedido criado já no status. Corpo em `try/catch ( \Throwable )` com `wc_get_logger()->error( ..., [ 'source' => 'order-print-station' ] )`. `catch_up` lê pedidos nos status escolhidos modificados nas últimas 24 h, até 200, e enfileira os elegíveis sem trabalho.
- [ ] **Step 4:** Rodar de novo. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: queue new orders automatically`.

---

### Task 4: Modelo da comanda

**Files:**
- Create: `includes/class-ticket.php`, `tests/unit/test-ticket.php`, `tests/e2e/suites/ticket.mjs`

**Interfaces:**
- Produces:
  - `Ticket::plain( string $html ): string`: tira tags, `<br>` vira `\n`, decodifica entidades, espaço rígido vira espaço, remove controles C0 e C1 menos `\n`
  - `Ticket::build( \WC_Order $order ): array`, `Ticket::sample(): array`
  - Filtro público `order_print_station_ticket` ( `$ticket`, `$order` )
- Modelo:

```
{ shop, number, datetime,
  service: 'delivery' | 'pickup' | null, service_label,
  items: [ { qty, name, details: [string], total } ],
  totals: [ { label, value } ], total: { label, value },
  customer: [ { label, value } ], note: { label, value } | null,
  currency: { code, symbol }, marks: [string], sample: bool }
```

`marks` nasce vazio; a Task 5 preenche.

- [ ] **Step 1: Escrever `test-ticket.php`**

```php
t_eq( 'R$ 12,00', Ticket::plain( '<span class="amount">R&#36;&nbsp;12,00</span>' ), 'valor sem HTML' );
t_eq( "Rua A\nCentro", Ticket::plain( 'Rua A<br/>Centro' ), 'quebra de linha' );
t_eq( 'Anap0', Ticket::plain( "Ana\x1bp\x00\xc2\x9b0" ), 'sem byte de controle' );
t_eq( 'a < b & c', Ticket::plain( 'a &lt; b &amp; c' ), 'entidades' );
```

- [ ] **Step 2: Escrever `suites/ticket.mjs`** sobre pedidos reais: 2 itens, um variável com atributo e um com meta de complemento; frete, taxa, cupom e imposto. Conferir: ordem e quantidade; `details` com variação e complemento e sem meta que começa com `_`; `totals` igual a `get_order_item_totals()` limpo, incluindo a forma de pagamento; `total` igual ao total do pedido; `service` = `delivery` com `flat_rate`, `pickup` com `local_pickup` e `pickup_location`, `null` sem frete; hora no fuso do site; endereço de entrega, ou o de cobrança se faltar; filtro altera `customer`; produto apagado depois da compra ainda sai pelo nome; rótulos no idioma do site mesmo com usuário em outro idioma.
- [ ] **Step 3:** Rodar `npm test` e `npm run test:e2e -- ticket`. Esperado: FAIL.
- [ ] **Step 4:** Implementar só com funções públicas: `get_order_number`, `get_items`, `get_formatted_meta_data`, `get_formatted_line_subtotal`, `get_order_item_totals`, `get_formatted_shipping_address`. A linha `order_total` vai para `total`. Envolver em `switch_to_locale( get_locale() )` e restaurar.
- [ ] **Step 5:** Rodar os dois. Esperado: PASS.
- [ ] **Step 6:** Commit `feat: build tickets from orders`.

---

### Task 5: Estação ativa e rotas REST

**Files:**
- Create: `includes/class-station.php`, `includes/class-rest.php`, `tests/e2e/suites/rest.mjs`

**Interfaces:**
- Consumes: `Queue`, `Settings`, `Intake::catch_up`, `Ticket::build`.
- Produces: `Station::start( string $id, string $device_id, string $name, bool $takeover, int $now ): array{ok: bool, current: ?array}`, `Station::owns( string $id ): bool`, `Station::touch( string $id, int $now ): void`, `Station::active( int $now ): ?array`. Opção `opstation_station`, sem autoload.
- Rotas em `order-print-station/v1`. `JobView` = Job mais `order_number`, `order_time`, `service_label`, `edit_url`.

| Rota (POST) | Corpo | Resposta |
|---|---|---|
| `/station/start` | `station_id, device_id, name, takeover` | `{ active: true }` ou 409 `opstation_busy` com `data.name` |
| `/station/poll` | `station_id, sending?: { id, token }` | `{ active, jobs: JobView[], old_count, settings, now }` |
| `/jobs/claim` | `station_id, job_id?, include_old?, include_tap?` | `{ job: JobView \| null, token, ticket }` |
| `/jobs/{id}/finish` | `token, ok, error_code` | `{ state }` ou 409 `opstation_stale` |
| `/jobs/{id}/wait-tap`, `/retry`, `/dismiss` | nada | `{ ok }` |
| `/jobs/dismiss-old` | nada | `{ count }` |
| `/orders/{id}/print` | nada | `{ job, station_active }` |
| `/settings` | parcial | ajustes completos |

- [ ] **Step 1: Escrever `suites/rest.mjs`:**
  - sem login e como cliente: 401 e 403 em todas as rotas; `Cache-Control` contém `no-store`;
  - `start` de `s1`; `start` de `s2` em outro aparelho: 409 com o nome; com `takeover: true`: 200, e o `poll` de `s1` devolve `active: false`;
  - mesmo `device_id` com outro `station_id`: assume sem `takeover` (Review Focus 3);
  - 91 s sem consulta: `s2` assume sem `takeover`;
  - `claim` de estação que não é a ativa: 409 `opstation_not_active`;
  - `claim` devolve `ticket.marks`: `[]` na primeira, `['POSSIBLE DUPLICATE']` se `maybe_printed`, `['REPRINT']` em segunda via, os dois se ambos;
  - pedido cancelado, reembolsado, no lixo ou apagado entre a fila e a reserva: `claim` pula, dispensa com `error_code` `order_cancelled` ou `order_missing` e devolve o próximo (Review Focus 1); segunda via pedida à mão de pedido cancelado sai;
  - `poll` com `sending` renova a reserva; `poll` chama `expire` sempre e `catch_up` no máximo a cada 60 s;
  - erro ao montar a comanda: trabalho vira falha `ticket_error`, a rota não devolve 500.
- [ ] **Step 2:** Rodar `npm run test:e2e -- rest`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. `permission_callback` único: `current_user_can( 'edit_shop_orders' )`. Argumentos com `sanitize_callback`; `station_id` e `device_id` são UUID.
- [ ] **Step 4:** Rodar de novo. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: station REST API`.

---

### Task 6: Botões Print, aviso de estação fechada, limpeza e desinstalação

**Files:**
- Create: `includes/class-admin.php`, `includes/class-watchdog.php`, `uninstall.php`, `tests/e2e/suites/admin.mjs`

**Interfaces:**
- Consumes: `Queue::enqueue`, `Queue::oldest_waiting`, `Queue::cleanup`, `Station::active`, `Settings::get`.
- Produces: `Admin::register(): void`; página `admin.php?page=order-print-station`, item "Print Station" no menu WooCommerce, com `<div id="opstation-root">` vazio. `Watchdog::check( int $now ): void`, `Watchdog::is_late( int $now ): bool`. Ações `opstation_check` (5 min) e `opstation_cleanup` (diária) no Action Scheduler.

- [ ] **Step 1: Escrever `suites/admin.mjs`** com Playwright, HPOS ligado e desligado:
  - "Print" na lista e na tela do pedido cria 1 trabalho `manual`; sem estação, a mensagem é `Order #N is in the print queue. It will print when a Print Station is open.`; com estação, `Order #N was sent to the Print Station.`; link com nonce inválido não cria nada;
  - 4 min 59 s de espera sem estação: `is_late` falso; 5 min 1 s: verdadeiro, aviso no wp-admin com link para a Estação; com estação ativa: falso;
  - `check` atrasado manda 1 e-mail ao destinatário de "New order", com quantidade e link, sem dado de cliente; de novo em 30 min: 0; em 61 min: mais 1; com `email_alert` falso: 0;
  - desativar cancela as ações agendadas e mantém a tabela; desinstalar apaga tabela e opções `opstation_*`.
- [ ] **Step 2:** Rodar `npm run test:e2e -- admin`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. Lista: filtro `woocommerce_admin_order_actions`. Tela do pedido: `woocommerce_order_actions_end`. Ambos apontam para `admin-post.php?action=opstation_print` com nonce e voltam à origem.
- [ ] **Step 4:** Rodar de novo. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: print buttons and closed-station alerts`.

---

### Task 7: Desenho da comanda no navegador

**Files:**
- Create: `src/text.js`, `src/escpos.js`, `src/raster.js`, `src/html.js`, `tests/js/{text,escpos}.test.mjs`, `tests/e2e/suites/render.mjs`
- Fonte: `D:\fmeira\cardapio-zap\src\lib\comanda-escpos.js` (limpeza, tabela, recuo)

**Interfaces:**
- Consumes: modelo da Task 4.
- Produces:
  - `toAscii( text, currency ): string`, `losesText( ticket ): boolean`
  - `ticketToBytes( ticket, { columns } ): Uint8Array`, `ticketToLines( ticket, { columns } ): string[]`
  - `drawTicket( ticket, { dots } ): HTMLCanvasElement`, `canvasToBytes( canvas ): Uint8Array`; `dots` = 384 (58 mm) ou 576 (80 mm)
  - `ticketToElement( ticket, { paper } ): HTMLElement`

- [ ] **Step 1: Escrever os testes de unidade**

```js
const eur = { code: 'EUR', symbol: '€' };
eq(toAscii('Açaí “grande” – 1…', eur), 'Acai "grande" - 1...');
eq(toAscii('€12.00', eur), 'EUR 12.00');
eq(toAscii('1\u202f234,56\u00a0€', eur), '1 234,56 EUR');
eq(toAscii('R$ 5,00', { code: 'BRL', symbol: 'R$' }), 'R$ 5,00');
eq(toAscii('a\x1bp\x00b', eur), 'a p b');
eq(losesText(ticketCom('Pizza 🍕')), true);
eq(losesText(ticketCom('Açaí')), false);
for (const columns of [24, 32, 42, 48]) {
  const lines = ticketToLines(enorme, { columns });        // nome de 200 letras, 60 itens, total de 14 letras
  ok(lines.every((l) => l.length <= columns));
  eq(letrasDe(lines), letrasDe(enorme));                   // sem espaços: quebra, não corta
}
```

Mais: em modo texto, todo byte fora de comando é menor que `0x80`; `marks` aparecem no topo e no rodapé; `sample` imprime `TEST`; `service` em tamanho duplo; ordem dos blocos igual ao spec; começa com `ESC @`.

- [ ] **Step 2:** Rodar `npm test`. Esperado: FAIL.
- [ ] **Step 3:** Implementar `text.js` e `escpos.js`.
- [ ] **Step 4:** Rodar `npm test`. Esperado: PASS.
- [ ] **Step 5: Escrever `suites/render.mjs`** no Chrome (módulos empacotados em memória pelo esbuild): `drawTicket` com texto em árabe, chinês e emoji mede 384 de largura e altura múltipla de 8; há pontos pretos nas três linhas; `canvasToBytes` decodificado de volta bate com o canvas; `ticketToElement` mostra `<script>` no nome do item como texto.
- [ ] **Step 6:** Implementar `raster.js` (fonte do sistema, limiar simples, imagem do encoder em faixas de até 256 linhas) e `html.js` (só `textContent`). Rodar `npm run test:e2e -- render`. Esperado: PASS.
- [ ] **Step 7:** Commit `feat: render tickets as text, image and HTML`.

---

### Task 8: Transportes

**Files:**
- Create: `src/device.js`, `src/transports/{index,bluetooth,serial,rawbt,system}.js`, `tests/js/transports.test.mjs`

**Interfaces:**
- Consumes: Task 7.
- Produces:
  - `loadDevice(): Device`, `saveDevice( Device )`. `Device = { deviceId, method, paper: 58 | 80, columns, mode: 'text' | 'image', silentSystem: false, baud: 9600 }`; padrão 58 mm, 32 colunas, texto. `localStorage` bloqueado: usa o padrão em memória
  - `availableMethods( env ): string[]`, `createTransport( device, env ): Transport`
  - `Transport = { method, needsTap, connected, name, connect( { all? } ), reconnect(): Promise<boolean>, disconnect(), print( ticket ): Promise<void>, onChange( fn ) }`
  - `class PrintError extends Error { code }`; códigos `not_connected`, `write_failed`, `timeout`, `no_service`, `cancelled`, `unsupported`

Perfis BLE:

| Nome | Serviço | Característica |
|---|---|---|
| `BlueTooth Printer`, `Printer001`, `MPT-II`, ou qualquer um que anuncie `18f0` | `000018f0-0000-1000-8000-00805f9b34fb` | `00002af1-0000-1000-8000-00805f9b34fb` |
| prefixo `TM-P` | `49535343-fe7d-4ae5-8fa9-9fafd205e455` | `49535343-8841-43f4-a8d4-ecbe34729bb3` |

- [ ] **Step 1: Escrever `transports.test.mjs`** com `env` falso (`bluetooth`, `serial`, `location`, `print`, `userAgent`, `isSecureContext`):
  - Bluetooth: bytes chegam inteiros e em ordem, em blocos de até 100; falha no 3º bloco rejeita com `write_failed` e nenhum bloco sai depois; bloco sem resposta por 10 s rejeita com `timeout`; dois `print` seguidos não se misturam;
  - característica só com `writeWithoutResponse`: usa esse modo, com 20 ms entre blocos;
  - queda: `onChange` avisa, `reconnect` volta ao mesmo aparelho sem novo seletor; `disconnect` pedido não reconecta sozinho;
  - seletor cancelado: `cancelled`; aparelho sem serviço conhecido: `no_service`; `connect( { all: true } )` usa `acceptAllDevices` com os dois serviços em `optionalServices`;
  - serial: abre com o `baud` do ajuste, espera cada escrita, falha com `write_failed`, `timeout` após 10 s, `reconnect` usa `getPorts()` se houver exatamente uma porta;
  - RawBT: abre `intent:base64,<bytes>#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`, `needsTap` verdadeiro;
  - sistema: `needsTap` falso só com `silentSystem`; a comanda seguinte substitui a anterior na página;
  - `availableMethods`: sem HTTPS, só `system` (e `rawbt` no Android); iPhone, só `system`.
- [ ] **Step 2:** Rodar `npm test`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. `print` decide texto ou imagem pelo `Device`. Nenhum erro de escrita vira só log. A troca de `@page` e o aparelho lembrado entre quedas seguem `cardapio-zap/src/lib/impressora.js`.
- [ ] **Step 4:** Rodar `npm test`. Esperado: PASS.
- [ ] **Step 5:** Commit `feat: bluetooth, serial, RawBT and system transports`.

---

### Task 9: A Estação

**Files:**
- Create: `src/{api,controller,alarm,ticker-worker,ui,main}.js`, `assets/station.css`, `tools/build.mjs`, `tests/js/controller.test.mjs`, `tests/e2e/suites/station.mjs`, `tests/e2e/fake-printer.js`
- Modify: `includes/class-admin.php` (carrega `assets/station.js` e entrega `strings`, `settings`, `sample`, `urls`, `versions`)

**Interfaces:**
- Consumes: rotas da Task 5, `Transport` da Task 8, `losesText` da Task 7.
- Produces: `npm run build`. `createController( { api, transport, clock, stationId, deviceId } )` com `start( { takeover } )`, `tick()`, `tap( jobId )`, `decideOld( 'print' | 'skip' )`, `runExclusive( fn )`, `setTransport( t )`, `state`, `onChange( fn )`. `state = { phase: 'idle' | 'running' | 'replaced' | 'logged_out' | 'offline', jobs, oldCount, needsConnection, suggestImage, alarm }`.
- `fake-printer.js` instala `navigator.bluetooth` falso e expõe `window.__printer = { jobs, failAfter, drop(), restore() }`.

- [ ] **Step 1: Escrever `controller.test.mjs`** com API e transporte falsos:
  - só reserva com impressora conectada; um trabalho por vez;
  - falha de escrita: informa `ok: false`, tenta reconectar e só então reserva de novo;
  - **resultado que não chega:** `finish` falha 3 vezes por rede; o controlador repete o mesmo resultado a cada `tick`, não reserva outro trabalho antes, e `print` foi chamado 1 vez (Review Focus 2);
  - `finish` com 409 `opstation_stale`: descarta e segue;
  - transporte com `needsTap`: chama `wait-tap`, alarme ligado; `tap` reserva com `include_tap`, imprime e conclui;
  - `oldCount > 0` ao iniciar: não reserva antigo até `decideOld`; pedido novo sai enquanto isso;
  - comanda que perderia letras em modo texto: imprime e liga `suggestImage` (Review Focus 4);
  - `active: false`: fase `replaced`, não imprime mais; 401 ou 403: `logged_out`; erro de rede: `offline`, volta sozinho;
  - alarme ligado com `failed`, `retrying`, `needs_tap`, `logged_out`, `offline` ou `needsConnection`; desligado nos demais.
- [ ] **Step 2:** Rodar `npm test`. Esperado: FAIL.
- [ ] **Step 3:** Implementar `api.js` (sobre `wp.apiFetch`, que já renova o nonce), `controller.js`, `alarm.js` (bipe por WebAudio a cada 5 s, liberado pelo Start) e `ticker-worker.js` (mensagem a cada 10 s). Rodar `npm test`. Esperado: PASS.
- [ ] **Step 4: Escrever `suites/station.mjs`** no WordPress real com impressora falsa:
  - Start, pedido novo: sai 1 vez em até 15 s, bytes contêm o número; recarregar e iniciar de novo: não repete;
  - `failAfter` no meio: volta e sai com `POSSIBLE DUPLICATE`; 3 falhas: linha `NOT PRINTED` e alerta; Try again imprime; Skip encerra;
  - Reprint sai com `REPRINT`;
  - dois contextos, 5 pedidos: 5 impressões no total, e o segundo pede confirmação para assumir;
  - duas abas no mesmo contexto: só a última imprime, a primeira mostra que foi substituída (Review Focus 3);
  - cookies apagados com a página aberta: alerta de login em até 15 s; nonce velho com login válido: segue imprimindo;
  - pedido de 40 min na fila: pergunta antes, com Print all e Skip;
  - 320 px de largura: sem rolagem horizontal; teclado alcança todos os botões; mudança de estado anunciada por `aria-live`;
  - nenhum texto "Printed" na tela; nenhuma requisição para fora do site.
- [ ] **Step 5:** Implementar o build (esbuild, `iife`, `es2020`, sem minificar, licença MIT do encoder no topo do arquivo gerado), `ui.js` e `main.js` segundo o desenho do spec: cabeçalho com estado, Test print e Printer; interruptor do automático; lista. Ajustes da loja (status, e-mail) e do aparelho em painel recolhível. `wakeLock` pedido no Start e ao voltar a ficar visível. Botões Disconnect e Change printer sempre à vista quando conectado. Tudo com `textContent`.
- [ ] **Step 6:** Rodar `npm run build && npm run test:e2e -- station`. Esperado: PASS. Conferir a tela em captura a 320, 768 e 1280 px.
- [ ] **Step 7:** Commit `feat: print station`.

---

### Task 10: Impressão de teste e diagnóstico

**Files:**
- Create: `src/diagnose.js`, `tests/js/diagnose.test.mjs`, `tests/e2e/suites/diagnose.mjs`
- Modify: `src/ui.js`, `src/escpos.js` e `src/raster.js` (régua)

**Interfaces:**
- Consumes: `Ticket::sample()` nos dados da página, `Device`, `Transport`, `runExclusive`.
- Produces: `nextStep( answer, { device, env, lastError } ): { change?: Partial<Device>, advice: string[] }`, `answer` = `ok | nothing | wrapped | wrong_letters | not_listed`; `advice` traz chaves de `strings`. `report( ctx ): string`.

- [ ] **Step 1: Escrever `diagnose.test.mjs`**

```js
eq(nextStep('wrapped', ctx({ columns: 32 })).change, { columns: 30 });
eq(nextStep('wrapped', ctx({ columns: 24 })).change, undefined);          // escada 48, 42, 40, 32, 30, 28, 24
eq(nextStep('wrong_letters', ctx({ mode: 'text' })).change, { mode: 'image' });
ok(nextStep('nothing', ctx({ secure: false })).advice.includes('needs_https'));
ok(nextStep('nothing', ctx({ method: 'bluetooth' })).advice.includes('check_paper'));
eq(nextStep('not_listed', ctx({ android: true })).advice, ['ble_vs_classic', 'show_all_devices', 'try_rawbt']);
eq(nextStep('not_listed', ctx({ windows: true })).advice, ['ble_vs_classic', 'show_all_devices', 'try_serial', 'try_system']);
```

`report` contém versões de WordPress, WooCommerce, PHP e plugin, navegador, método, papel, colunas, modo, nome da impressora e último erro; não contém número de pedido, domínio, nem dado de cliente.

- [ ] **Step 2:** Rodar `npm test`. Esperado: FAIL.
- [ ] **Step 3:** Implementar. O teste não passa pela fila. Régua: dígitos `1234567890` repetidos até `columns`. No modo imagem, acrescenta o alfabeto do idioma do site (`Intl.Locale` para a escrita; latino acentuado, cirílico, grego, árabe, hebraico, chinês, japonês, coreano, tailandês, devanágari). Depois do teste, a tela pergunta o que saiu e aplica `change` com um botão.
- [ ] **Step 4: Escrever e passar `suites/diagnose.mjs`:** teste sai com a régua certa e `TEST`; "Lines are broken" muda para 30 e o teste seguinte tem régua de 30; copiar diagnóstico põe o texto na área de transferência; durante o teste, pedido novo espera e sai depois.
- [ ] **Step 5:** Commit `feat: test print and guided diagnosis`.

---

### Task 11: Tradução, readme, Plugin Check e MySQL

**Files:**
- Create: `order-print-station/readme.txt`, `languages/order-print-station-pt_BR.po`, `tools/{build-i18n,check-i18n,i18n-lib}.mjs` (do Botfare), `tests/mysql/race.sh`, `.github/workflows/e2e.yml`

- [ ] **Step 1:** Copiar as ferramentas de tradução, trocar o domínio, traduzir tudo para pt-BR. `npm test` passa a incluir `check-i18n`. Esperado: `0 problems`.
- [ ] **Step 2:** Escrever o readme em inglês pela skill `humanizer`. Obrigatório: promessa do spec sem "guaranteed"; tabela de formas de imprimir com os rótulos atuais ("Experimental" para as três até a Task 12); a página precisa ficar aberta; Chrome pede a impressora Bluetooth de novo ao recarregar; iPhone só pela janela de impressão; fonte do JS em `src/` e no repo; encoder MIT creditado; seção de privacidade.
- [ ] **Step 3:** Criar `npm run build:zip` (build e zip da pasta do plugin). Rodar o Plugin Check no Playground sobre o conteúdo do zip. Esperado: 0 erros. Avisos: corrigir ou justificar no corpo do PR.
- [ ] **Step 4: `race.sh`** no CI com serviço MySQL 8: instala WordPress e WooCommerce por WP-CLI, cria 20 trabalhos, dispara 10 processos `wp eval` reservando em paralelo. Falha se algum trabalho foi reservado duas vezes ou se sobrou algum. O Playground usa SQLite, então só este teste prova a reserva no banco das lojas. Não há MySQL nem Docker nesta máquina: ele roda pela primeira vez no PR.
- [ ] **Step 5:** `e2e.yml`: todas as suítes em PHP 7.4 e 8.3, mais `race.sh`.
- [ ] **Step 6:** Instalar o zip num WordPress limpo e rodar a suíte `boot` sobre ele. Esperado: PASS.
- [ ] **Step 7:** Commit `docs: readme, pt-BR and release checks`.

---

### Task 12: Papel e publicação

**Files:**
- Create: `docs/paper-tests.md`
- Modify: `order-print-station/readme.txt`, `src/ui.js` (rótulos)

O passo 1 pode ser feito já, em paralelo à Task 1; o resultado só muda a ordem dos testes em papel e os rótulos.

- [ ] **Step 1: [Flávio]** No Cardápio Zap, Chrome do Android: Impressora > Bluetooth direto > Conectar. Anotar se a Mprinter-58MMB aparece, com que nome, e se o teste imprime.
- [ ] **Step 2:** Instalar o zip num site HTTPS de teste escolhido pelo Flávio.
- [ ] **Step 3: [Flávio, com roteiro]** Registrar em `paper-tests.md` data, aparelho, forma e resultado de cada linha:
  - RawBT no Android: teste, pedido, 3 pedidos seguidos;
  - Windows pareado como porta COM: teste, automático, desligar a impressora no meio, religar;
  - Bluetooth direto, se o passo 1 passou: o mesmo do Windows;
  - modo imagem com acentos, em cada forma que funcionou;
  - uma hora aberta recebendo pedidos, um a cada 5 minutos: 12 comandas, nenhuma repetida sem marca, nenhuma faltando.
- [ ] **Step 4:** Falha em papel: skill `systematic-debugging`, teste automático que reproduz, correção, repetir a linha.
- [ ] **Step 5:** Atualizar rótulos no readme e na tela: "Tested" só para as formas que passaram, com o modelo citado.
- [ ] **Step 6:** Pedir o OK do Flávio para criar o repo público `flavioricardo/order-print-station`. Com o OK: publicar `main` (só docs), abrir o PR de `feat/v1`, rodar `code-review`, corrigir, conferir `ci`, `e2e` e MySQL verdes, e só então mergear.
- [ ] **Step 7:** O envio ao WordPress.org é outro pedido de OK, depois do merge.
