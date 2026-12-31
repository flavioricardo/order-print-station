# STATE — order-print-station

> **Convenção deste arquivo:** só fato vivo — o que é verdade hoje e o que está
> aberto. Histórico de como chegamos aqui vive no `git log`. Ao fechar uma
> pendência, apague-a daqui (o commit registra); se ela deixou algo ainda por
> fazer, promova essa linha para Pendências. Nunca seção "Resolvidas"/"Feito"
> (o CI barra). Limite: ~150 linhas.

## Status

- **Fase:** versão 0.1.0 aprovada e publicada no WordPress.org em 2026-12-31. Falta papel.
- **No ar:** https://wordpress.org/plugins/order-print-station/ (SVN https://plugins.svn.wordpress.org/order-print-station; cópia de trabalho local em `../order-print-station-svn`, fora deste repo).

## Decisões

- Objetivo é visibilidade do Flávio como dev WordPress; plugin inteiro grátis, GPL, sem conta nem serviço externo. Spec e plano em `docs/superpowers/`.
- A tela diz "Sent to printer", nunca "Printed": o navegador não sabe se saiu papel.
- Só vira "Tested" no readme o que passou em papel (`docs/paper-tests.md`).
- Peças da página do WordPress.org em `.wordpress-org/` (vão pro `assets/` do SVN, não no zip); `tools/make-assets.mjs` redesenha ícone e banners.
- Versão nova: subir `Version` e `Stable tag`, PR, `npm run build:zip`, conteúdo do zip em `trunk/`, `svn cp trunk tags/X.Y.Z`, um commit só. Não passa por análise de novo.
- Tradução pt_BR fica fora do pacote, em `languages/` na raiz.
- Testes não exigem PHP nem Docker: WASM e WordPress Playground (SQLite). Reserva concorrente em MySQL só roda no CI.

## Pendências

- [ ] **Aprovar a tradução pt_BR**: 141 textos importados aguardam revisão em https://translate.wordpress.org/locale/pt-br/default/wp-plugins/order-print-station/. Pedido de PTE enviado em 2026-12-31 em https://br.wordpress.org/team/ (moderação; não cobrar no Slack). Aceito o pedido, o Flávio aprova os textos; o pacote pt_BR sai com 90% aprovado | [humano] equipe pt_BR
- [ ] **Testar a Mprinter-58MMB em "Bluetooth direto"** no Cardápio Zap (Chrome do Android) e anotar se aparece e imprime | [humano] impressora dele
- [ ] **Testes em papel** com o roteiro de `docs/paper-tests.md`, num site HTTPS de teste | [humano] impressora dele
- [ ] Conferir `ci`, `e2e` e `mysql` verdes no último commit do PR antes de mergear (não há MySQL local)
- [ ] `e2e (7.4)` caiu uma vez em 2026-12-31: login do cliente em `tests/e2e/suites/admin.mjs` passou dos 30 s padrão; passou ao repetir. Se voltar, usar o limite de 90 s que `tests/e2e/run.mjs` já usa no login
- [ ] Menores deixados pela revisão: `°` sai `?`; clique duplo no mesmo milissegundo pode imprimir duas vezes sem marca; resposta 4xx ao concluir gera segunda via marcada; `iconv` sem alternativa; reconexão Bluetooth sem limite de tempo; som do alerta pode não voltar depois de o celular dormir; lista mostra 50 linhas
