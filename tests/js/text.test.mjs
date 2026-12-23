import test from 'node:test';
import assert from 'node:assert/strict';
import { losesText, toAscii } from '../../order-print-station/src/text.js';
import { eur, ticket } from './fixtures.mjs';

const brl = { code: 'BRL', symbol: 'R$' };

test('accents and typographic signs become plain letters', () => {
	assert.equal(toAscii('Açaí “grande” – 1…', eur), 'Acai "grande" - 1...');
	assert.equal(toAscii('Straße Łódź Smørrebrød 2×', eur), 'Strasse Lodz Smorrebrod 2x');
	assert.equal(toAscii('1º andar ½', eur), '1o andar 1/2');
});

test('currency signs outside ASCII become the code', () => {
	assert.equal(toAscii('€12.00', eur), 'EUR 12.00');
	assert.equal(toAscii('1\u202f234,56\u00a0€', eur), '1 234,56 EUR');
	assert.equal(toAscii('12€', eur), '12 EUR');
	assert.equal(toAscii('-€5.00', eur), '-EUR 5.00');
	assert.equal(toAscii('10,00 zł', { code: 'PLN', symbol: 'zł' }), '10,00 PLN');
	assert.equal(toAscii('R$ 5,00', brl), 'R$ 5,00');
	assert.equal(toAscii('$5.00', { code: 'USD', symbol: '$' }), '$5.00');
});

test('a currency sign made of letters leaves words alone', () => {
	const pln = { code: 'PLN', symbol: 'zł' };
	assert.equal(toAscii('Jan Kozłowski, 12,00 zł', pln), 'Jan Kozlowski, 12,00 PLN');
	assert.equal(toAscii('12zł', pln), '12 PLN');
	assert.equal(toAscii('Kčerný 5 Kč', { code: 'CZK', symbol: 'Kč' }), 'Kcerny 5 CZK');
});

test('control bytes never reach the printer', () => {
	assert.equal(toAscii('a\x1bp\x00b', eur), 'a p b');
	assert.equal(toAscii('a\x9bb', eur), 'a b');
});

test('invisible characters leave no mark', () => {
	assert.equal(toAscii('ca\u200bke\ufe0f\u00ad', eur), 'cake');
});

test('says when text mode would lose letters', () => {
	assert.equal(losesText(ticket()), false);
	assert.equal(losesText(ticket({ shop: 'Açaí?' })), false);
	assert.equal(losesText(ticket({ items: [{ qty: 1, name: 'Pizza 🍕', details: [], total: '€1' }] })), true);
	assert.equal(losesText(ticket({ note: { label: 'Note', value: 'بدون بصل' } })), true);
	assert.equal(toAscii('Pizza 🍕', eur), 'Pizza ?');
});
