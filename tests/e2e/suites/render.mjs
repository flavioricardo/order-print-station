import path from 'node:path';
import { build } from 'esbuild';
import { root } from '../harness.mjs';
import { huge, ticket } from '../../js/fixtures.mjs';

export default async function ({ t, browser }) {
	const bundle = await build({
		stdin: { contents: "export * from './raster.js'; export * from './html.js';", resolveDir: path.join(root, 'order-print-station/src') },
		bundle: true, write: false, format: 'iife', globalName: 'draw',
	});
	const page = await (await browser()).newPage();
	await page.setContent('<!doctype html><body></body>');
	await page.addScriptTag({ content: bundle.outputFiles[0].text });

	t.section('render: image');
	const scripts = ticket({
		items: [
			{ qty: 1, name: 'بيتزا مارغريتا كبيرة مع جبن إضافي وزيتون', details: [], total: '€12.00' },
			{ qty: 2, name: '宫保鸡丁米饭套餐加辣多放花生不要葱蒜香菜酱油分开放', details: ['大份'], total: '€8.00' },
			{ qty: 3, name: 'Pizza 🍕🍕', details: [], total: '€9.00' },
		],
		marks: ['REPRINT'],
	});
	for (const [name, data] of [['other scripts', scripts], ['huge', huge]]) {
		for (const dots of [384, 576]) {
			const out = await page.evaluate(([data, dots]) => {
				const canvas = draw.drawTicket(data, { dots });
				const { data: px } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
				const dark = (x, y) => px[(y * canvas.width + x) * 4] < 128;
				// Columns next to the paper edge must stay white: ink there was cut.
				let edge = 0;
				let rows = 0;
				for (let y = 0; y < canvas.height; y++) {
					if (dark(0, y) && !dark(1, y) || dark(canvas.width - 1, y) && !dark(canvas.width - 2, y)) edge++;
					let ink = false;
					for (let x = 0; x < canvas.width && !ink; x++) ink = dark(x, y);
					if (ink) rows++;
				}
				// Decode the raster commands back and compare dot by dot.
				const bytes = draw.canvasToBytes(canvas);
				let y = 0;
				let wrong = 0;
				let tallest = 0;
				for (let i = 0; i < bytes.length; i++) {
					if (bytes[i] !== 0x1d || bytes[i + 1] !== 0x76 || bytes[i + 2] !== 0x30) continue;
					const w = bytes[i + 4] + 256 * bytes[i + 5];
					const h = bytes[i + 6] + 256 * bytes[i + 7];
					tallest = Math.max(tallest, h);
					for (let r = 0; r < h; r++) {
						for (let x = 0; x < w * 8; x++) {
							const bit = (bytes[i + 8 + r * w + (x >> 3)] >> (7 - (x & 7))) & 1;
							if (Boolean(bit) !== dark(x, y + r)) wrong++;
						}
					}
					y += h;
					i += 7 + w * h;
				}
				return { width: canvas.width, height: canvas.height, rows, edge, wrong, decoded: y, tallest, reset: bytes[0] === 0x1b && bytes[1] === 0x40 };
			}, [data, dots]);
			t.eq([out.width, out.height % 8, out.decoded, out.wrong, out.reset], [dots, 0, out.height, 0, true], `${name}, ${dots} dots: bytes match the drawing`);
			t.ok(out.tallest <= 256, `${name}, ${dots} dots: strips of at most 256 rows`);
			t.ok(out.rows > 200, `${name}, ${dots} dots: there is ink`);
			t.eq(out.edge, 0, `${name}, ${dots} dots: no text cut at the edge`);
		}
	}
	const ink = await page.evaluate((data) => ['بيتزا', '宫保鸡丁', '🍕'].map((name) => {
		const height = (n) => draw.drawTicket({ ...data, items: [{ qty: 1, name: n, details: [], total: '' }] }, { dots: 384 });
		const count = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 0 && v < 128).length;
		return count(height(name)) > count(height('')) + 50;
	}), ticket());
	t.eq(ink, [true, true, true], 'Arabic, Chinese and emoji leave ink');

	t.section('render: HTML');
	const html = await page.evaluate((data) => {
		const el = draw.ticketToElement(data, { paper: 58 });
		document.body.replaceChildren(el);
		return { scripts: el.querySelectorAll('script, img').length, text: el.innerText, html: el.outerHTML.slice(0, 200), width: el.getBoundingClientRect().width, overflow: el.scrollWidth > el.clientWidth };
	}, { ...huge, items: [{ qty: 1, name: '<script>alert(1)</script><img src=x onerror=alert(2)>' + 'x'.repeat(200), details: [], total: 'R$ 5,00' }] });
	t.ok(html.text.includes('<script>alert(1)</script>'), 'markup in a name shows as text');
	t.eq([html.scripts, html.overflow], [0, false], 'and never runs, and nothing overflows');
	t.ok(html.width <= (58 / 25.4) * 96 + 1, 'fits 58 mm paper');
	await page.close();
}
