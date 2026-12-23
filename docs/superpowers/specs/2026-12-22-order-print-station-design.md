# Order Print Station para WooCommerce: design

Status: aprovado pelo Flávio em 2026-12-22.
Marca "(Claude)" = escolha de quem escreveu, não pedido do Flávio. O resto veio
da conversa de 2026-12-22.

## Intenção

Dar visibilidade ao Flávio como dev WordPress, igual ao Botfare. O plugin é
vitrine; receita vem de implantação e suporte.

**Promessa:** imprime o pedido do WooCommerce na térmica que a loja já tem,
direto do navegador, sem conta e sem serviço de nuvem, com a estação aberta.
Impressão garantida não é prometida.

**Para quem:** loja que prepara pedido na hora (restaurante, padaria, açaí), em
qualquer país. Outra loja pode usar, mas não guia o desenho.

## Objetivos

1. Imprimir o pedido novo sozinho, uma vez, com a estação aberta.
2. Mandar imprimir um pedido a partir de qualquer aparelho.
3. Mostrar com destaque o que não imprimiu e deixar tentar de novo.
4. Ir da instalação ao primeiro teste em papel em cerca de 5 minutos.
5. Explicar o que falhou quando a impressora não funciona.

## Não objetivos

- Versão Pro, conta, servidor do Flávio, telemetria.
- Editor visual de layout, logo, QR code, código de barras, gaveta.
- Via de cozinha sem preço, várias impressoras, roteamento por categoria.
- Aplicativo fora do wp-admin com login próprio (pode vir depois, sobre esta base).
- Impressora de rede (Ethernet/Wi-Fi), que o navegador não alcança.
- Modelos "cat printer", que só aceitam imagem em protocolo próprio (Claude).

## Antiobjetivos

Perder pedido sem aviso; dizer "impresso" sem poder provar; atrapalhar o
checkout; mandar dado de cliente para fora do site; prometer modelo de
impressora que ninguém testou.

## Restrições

- **Chrome perde a impressora Bluetooth quando a página recarrega.** Reconectar
  sem toque depende de flag. Dentro da mesma página aberta, dá para reconectar.
- Bluetooth e serial exigem HTTPS e Chrome ou Edge. No iPhone sobra a janela de
  impressão.
- O navegador não alcança Bluetooth clássico no Android. Ali só pelo app RawBT,
  que pede um toque por impressão.
- O navegador só dá acesso a serviço BLE declarado antes. Impressora com serviço
  fora da nossa lista não funciona até o serviço ser incluído.
- Enviar sem erro não prova que saiu papel.
- Hardware de teste: a Mprinter-58MMB do Flávio (58 mm, 48 mm úteis, 203 DPI,
  Bluetooth e USB). Nada de 80 mm. Ele a usa pelo RawBT.
- **BLE dela não confirmado.** O Flávio diz que tem; a spec do guia da impressora
  do Cardápio Zap diz Bluetooth 3.0 clássico com 4.0 opcional, tirado do manual
  de um modelo de ficha parecida (ZJ-5807DD), sem teste no aparelho.
- WordPress.org: GPL, código-fonte legível do que for empacotado, nada externo
  sem consentimento.

## Caminhos considerados

| Caminho | Troca | Resultado |
|---|---|---|
| **A. Tela própria no painel, a Estação** | Segura a conexão e permite fila no servidor; é uma tela a mais para manter aberta | **Escolhido pelo Flávio** |
| B. Botões na lista de pedidos do WooCommerce | Menos código; perde a conexão a cada clique, automático frágil | Descartado |
| C. Aplicativo web fora do painel | Funcionário não entra no wp-admin; exige login paralelo com dados de clientes | Fica para depois |

## Decisões do Flávio

- Começar pelo plugin de comanda térmica.
- Mesmo propósito do Botfare, do que decorre: grátis, GPL, sem Pro, inglês como
  base e pt-BR traduzido.
- Estação de impressão no painel.
- Testes em papel na portátil de 58 mm com BLE dele.

Apresentados na conversa e não contestados: público de comida pronta, foco em
teste e diagnóstico, texto simples por padrão com modo imagem opcional, botão do
pedido mandando para a fila, registro de impresso no servidor.

## Comportamento

### Estação

Página em WooCommerce > Print Station.

```
Print Station            ● Connected   [Test print] [Printer]
Print new orders automatically  [on]
------------------------------------------------------------
#1042  19:32  Delivery   ✓ Sent to printer        [Reprint]
#1043  19:35  Pickup     ✗ NOT PRINTED            [Try again]
```

- Abre com um botão **Start**. Esse toque conecta a impressora, libera o som de
  alerta e pede ao navegador para manter a tela acesa.
- Consulta a fila a cada 10 segundos (Claude).
- Mostra "Sent to printer", nunca "Printed" (Claude): é o que dá para afirmar.
- Uma estação ativa por loja (Claude). Outro aparelho que abrir a página vê a
  fila e pode assumir, com confirmação. A anterior para de imprimir.
- Exige a permissão de editar pedidos do WooCommerce.
- A página fica aberta o dia todo: o nonce da API precisa se renovar sozinho.
  Se o login expirar ou a internet cair, a tela mostra alerta em destaque e som.

### Entrada na fila

- **Automática:** interruptor da loja, desligado na instalação. Ligado, cada
  pedido que chega a um status escolhido entra uma vez. Padrão: `processing`;
  `on-hold` é opcional (Claude). Pedido pago antes da ativação
  não entra; feito antes e pago depois entra, até 30 dias após ser feito.
- **Manual:** botão "Print" na tela e na lista de pedidos do WooCommerce. Vai
  para a fila, e a estação imprime. Sem estação ativa, o pedido
  entra na fila do mesmo jeito e o botão avisa que só sai quando a estação
  abrir (Claude).
- Falha ao gravar na fila nunca interrompe o checkout: vai para o log do
  WooCommerce, e a estação procura pedidos recentes que ficaram de fora.

### Estados

| Estado | Significa | O que acontece |
|---|---|---|
| Esperando | Na fila | A estação pega o mais antigo |
| Enviando | Uma estação reservou | Reserva vence em 60 s |
| Enviado | Bytes entregues sem erro | Permite segunda via |
| Aguardando toque | RawBT ou janela do sistema | Alerta e som até alguém tocar em Print; sem prazo de reserva |
| Tentando de novo | Erro, queda ou reserva vencida | Alerta na tela; volta sozinho à fila |
| Falhou | Terceira tentativa sem sucesso | Alerta e som até alguém resolver |

- A reserva é atômica no servidor: dois aparelhos nunca pegam o mesmo trabalho.
- Caiu no meio: volta sozinho à fila quando a impressora reconectar, até 3
  tentativas. Da segunda em diante o papel traz "POSSIBLE DUPLICATE". Repetir
  com aviso é melhor que perder (Claude).
- Página fechada ou recarregada durante o envio: a reserva vence e vale a mesma
  regra, mesmo que o papel tenha saído inteiro (Claude).
- Segunda via pedida por alguém traz "REPRINT".
- Ao abrir a estação com pedidos esperando há mais de 30 minutos, ela pergunta
  antes de imprimir, para não despejar a fila antiga (Claude).

### Aviso com a estação fechada

Se um trabalho, automático ou manual, esperar mais de 5 minutos sem estação
ativa: aviso no
wp-admin e um e-mail para o destinatário de "novo pedido" do WooCommerce, no
máximo um por hora. O e-mail pode ser desligado (Claude). Ele depende do
agendador do WordPress, então pode atrasar em site sem visitas.

### Formas de imprimir

| Forma | Serve para | Automático | Rótulo na 1.0 |
|---|---|---|---|
| Bluetooth direto | BLE, celular e computador | Sim | Testado se a Mprinter tiver BLE e passar no papel; senão, Experimental |
| USB ou serial | USB serial, Bluetooth pareado no Windows | Sim | Experimental até testar em papel |
| App RawBT | Bluetooth clássico no Android | Não, um toque cada | Experimental até testar em papel |
| Janela do sistema | Térmica com driver, iPhone | Só com o Chrome em modo quiosque de impressão | Suportado |

O ajuste (forma, papel de 58 ou 80 mm, letras por linha, modo texto ou imagem)
fica guardado no aparelho, porque a impressora é do aparelho.

Com RawBT ou janela do sistema, o pedido novo chega à estação, toca o alerta e
espera um toque. A página não consegue saber se o Chrome está em modo quiosque
de impressão, então há uma opção no aparelho, "This device prints without the
dialog", que libera o automático na janela do sistema (Claude).

Na janela do sistema e no RawBT não há retorno: a estação marca "Sent" ao
entregar o trabalho, e a ajuda da tela diz isso.

### Teste e diagnóstico

"Test print" imprime no modo escolhido: régua de letras e um pedido de exemplo.
No modo imagem, inclui o alfabeto do idioma do site. Depois pergunta o que saiu
e age:

- Nada: confere HTTPS, navegador, conexão e papel, e sugere outra forma.
- Linha quebrada: diminui as letras por linha.
- Letra errada: sugere o modo imagem.
- Impressora não aparece: explica BLE contra Bluetooth clássico e indica RawBT,
  USB ou janela do sistema.

Um botão copia o diagnóstico (versões, navegador, forma, nome da impressora,
último erro), sem dado de cliente, para colar no fórum de suporte.

### Comanda

Ordem: loja; número e hora do pedido no fuso do site; DELIVERY ou PICKUP em
letra grande; itens com quantidade, variações e complementos; subtotal, entrega,
taxas, desconto, impostos e total; pagamento; cliente, telefone, endereço;
observação do cliente. Uma via.

- O servidor monta um modelo único em campos de texto. Os três desenhos (texto
  ESC/POS, imagem e HTML da janela do sistema) leem esse modelo.
- Número, itens, complementos, valores e método de entrega saem pelas funções
  públicas do WooCommerce, para respeitar plugins de terceiros. Dados que elas
  não expõem entram por um filtro documentado.
- Nada é recalculado: vale o que o pedido gravou.
- **Texto (padrão):** sem acento, só ASCII; moeda fora do ASCII sai pelo código
  (`EUR 12.00`). Caracteres de controle vindos do cliente são removidos, porque
  virariam comando da impressora.
- **Imagem:** a comanda é desenhada e enviada como figura. Mais lenta, aceita
  qualquer alfabeto. Se o texto fosse trocar letras por "?", a estação sugere
  este modo.

## Dados e privacidade

- Tabela própria para a fila: pedido, origem, estado, tentativas, estação,
  horários e código de erro. Sem nome, telefone ou endereço.
- Trabalhos concluídos são apagados depois de 30 dias (Claude).
- Desinstalar apaga tabela e opções. Desativar mantém.
- Nada sai do site, fora o e-mail de aviso. O RawBT roda no aparelho da loja.
- Respostas da API nunca ficam em cache.

## Requisitos técnicos

- WordPress e WooCommerce: as duas últimas versões principais no lançamento;
  hoje WordPress 7.2 e WooCommerce 11.4. PHP 7.4 (Claude).
- Compatível com o armazenamento novo de pedidos (HPOS) e com o checkout em blocos.
- Biblioteca `@point-of-sale/receipt-printer-encoder` (MIT) para montar o
  ESC/POS, empacotada no plugin.
- Envio por Bluetooth e serial em código próprio (Claude). As bibliotecas
  `@point-of-sale` de Bluetooth e serial não repassam erro de escrita a quem
  mandou imprimir, e um pedido pela metade apareceria como enviado. Próprio, o
  envio espera a escrita de cada bloco e falha quando ela falha. A lista de
  serviços BLE conhecidos sai da biblioteca, sem os "cat printers".
- Aproveitar do Cardápio Zap (`D:\fmeira\cardapio-zap\src\lib`): fila de envio,
  reconexão dentro da página, limpeza de texto e desenho ESC/POS. O modelo da
  comanda e o envio são novos. O código é do
  Flávio e pode ir para GPL.
- Repositório público `flavioricardo/order-print-station`, criado só depois da
  aprovação. Nome e slug "Order Print Station" (Claude): livre no WordPress.org
  em 2026-12-22.

## Como saber que funciona

0. **Antes de tudo:** conferir se a Mprinter aparece em "Bluetooth direto" no
   Cardápio Zap e imprime o teste. Se não, o primeiro caminho testado em papel
   passa a ser a porta COM no Windows, que também imprime sozinha.

1. **Unidade:** modelo da comanda, largura em 32 e 48 colunas, texto limpo,
   reserva atômica, estados e vencimento.
2. **Navegador com WordPress e WooCommerce reais** e impressora falsa que guarda
   os bytes: pedido novo sai uma vez; não repete ao recarregar; queda no meio
   volta marcada; dois aparelhos não duplicam; login expirado alerta; falha na
   fila não quebra o checkout.
3. **Papel, com o Flávio:** Mprinter-58MMB, texto e imagem, desligar no meio, uma
   hora aberta recebendo pedidos. Pelo RawBT no Android e, no Windows, pela porta
   COM criada ao parear. Pelo Bluetooth direto também, se ela tiver BLE.
4. **Plugin Check** do WordPress.org sem erro.

Só entra como "testado" no readme o que passou no item 3.

## Fica para quem constrói

Estrutura de arquivos, biblioteca de interface, formato das rotas, esquema exato
da tabela, som do alerta, aparência dentro do padrão do wp-admin e textos finais.
