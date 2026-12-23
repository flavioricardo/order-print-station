# STATE — order-print-station

> **Convenção deste arquivo:** só fato vivo — o que é verdade hoje e o que está
> aberto. Histórico de como chegamos aqui vive no `git log`. Ao fechar uma
> pendência, apague-a daqui (o commit registra); se ela deixou algo ainda por
> fazer, promova essa linha para Pendências. Nunca seção "Resolvidas"/"Feito"
> (o CI barra). Limite: ~150 linhas.

## Status

- **Fase:** primeira versão completa no branch `feat/v1`, sem repositório remoto. Falta papel e publicação.
- **No ar:** nada.

## Decisões

- Objetivo é visibilidade do Flávio como dev WordPress; plugin inteiro grátis, GPL, sem conta nem serviço externo. Spec e plano em `docs/superpowers/`.
- A tela diz "Sent to printer", nunca "Printed": o navegador não sabe se saiu papel.
- Só vira "Tested" no readme o que passou em papel (`docs/paper-tests.md`).
- Tradução pt_BR fica fora do pacote, em `languages/` na raiz.
- Testes não exigem PHP nem Docker: WASM e WordPress Playground (SQLite). Reserva concorrente em MySQL só roda no CI.

## Pendências

- [ ] **Testar a Mprinter-58MMB em "Bluetooth direto"** no Cardápio Zap (Chrome do Android) e anotar se aparece e imprime | [humano] impressora dele
- [ ] **Testes em papel** com o roteiro de `docs/paper-tests.md`, num site HTTPS de teste | [humano] impressora dele
- [ ] **OK para criar o repo público** `flavioricardo/order-print-station` e abrir o PR de `feat/v1` | [humano]
- [ ] **`tests/mysql/race.sh` nunca rodou**: não há MySQL nesta máquina. Conferir o job `mysql` verde no primeiro PR antes de mergear
- [ ] **Decidir: pedido feito antes de ligar o automático e pago depois deve imprimir?** Hoje não imprime (spec: "Pedido anterior à ativação não entra"). Mudança em `Intake::eligible` e `catch_up` | [humano]
- [ ] Menores deixados pela revisão: `°` sai `?`; clique duplo no mesmo milissegundo pode imprimir duas vezes sem marca; resposta 4xx ao concluir gera segunda via marcada; `iconv` sem alternativa; reconexão Bluetooth sem limite de tempo; som do alerta pode não voltar depois de o celular dormir; lista mostra 50 linhas
