# Testes em papel

Só vira "Tested" no readme e na tela a forma que passou aqui, com o modelo citado.
Impressora: Mprinter-58MMB (58 mm, Bluetooth e USB).

## Preparar

1. Instalar `build/order-print-station.zip` num site HTTPS de teste com WooCommerce. Não usar loja com pedidos reais.
2. O pacote sai em inglês: a tradução vem do WordPress.org depois da aprovação. Para testar em português, copiar `languages/order-print-station-pt_BR.mo` para `wp-content/languages/plugins/` do site.
3. WooCommerce > Print Station > Printer and settings: escolher a forma de imprimir.
4. Apertar Test print e responder o que saiu, até "It looks right".
5. Ligar "Print new orders automatically" e apertar Start.

## Roteiro e resultados

| Forma | O que fazer | Esperado | Data e aparelho | Resultado |
|---|---|---|---|---|
| RawBT, Android | Test print | Comanda com TEST e régua inteira numa linha | | |
| RawBT, Android | Fazer 1 pedido, tocar em Print | Uma comanda | | |
| RawBT, Android | Fazer 3 pedidos seguidos, tocar em cada | Três comandas, na ordem | | |
| RawBT, Android | Tocar em Print com internet bem lenta | O app abre, ou a tela pede novo toque; nunca "Sent" sem o app abrir | | |
| Modo imagem, Bluetooth | Afastar o celular no meio da impressão e voltar, com a impressora ligada | A segunda via sai inteira e legível, não com lixo no começo | | |
| Janela do sistema, iPhone | Tocar em Print | A janela de impressão abre | | |
| Windows, porta COM | Parear, Test print | Comanda com TEST | | |
| Windows, porta COM | Fazer 1 pedido sem tocar em nada | Sai em até 15 s | | |
| Windows, porta COM | Desligar a impressora no meio de uma comanda | Tela avisa; não diz enviado | | |
| Windows, porta COM | Religar a impressora | Comanda sai com POSSIBLE DUPLICATE | | |
| Bluetooth direto | As quatro linhas do Windows | Igual | | |
| Imagem, em cada forma que passou | Test print em português | Acentos certos, sem corte | | |
| A melhor forma | Uma hora aberta, um pedido a cada 5 min | 12 comandas, nenhuma faltando, nenhuma repetida sem marca | | |

O navegador não sabe se o papel acabou. Para esse caso, o certo é a tela dizer "Sent to printer" e a segunda via sair pelo botão Reprint.
