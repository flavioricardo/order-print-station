// Draws the icon and the banners of the WordPress.org page into .wordpress-org/.
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const OUT = '.wordpress-org';
mkdirSync(OUT, { recursive: true });

const zigzag = (x, y, width, teeth, depth) => Array.from({ length: teeth }, (_, i) => {
	const step = width / teeth;
	return `L${x + width - step * (i + 0.5)} ${y + depth} L${x + width - step * (i + 1)} ${y}`;
}).join(' ');
const paper = (x, y, width, height, teeth, depth) => `<path fill="#fff" d="M${x} ${y} H${x + width} V${y + height} ${zigzag(x, y + height, width, teeth, depth)} Z"/>`;
const bar = (x, y, width, height, fill = '#3858e9') => `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${height / 2}" fill="${fill}"/>`;

// The paper goes up out of the printer, so its torn edge is at the top.
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">
<rect width="256" height="256" rx="48" fill="#3858e9"/>
<g transform="rotate(180 128 92)">${paper(72, 22, 112, 124, 7, 9)}</g>
${bar(90, 62, 76, 13)}${bar(90, 88, 76, 13)}${bar(90, 114, 46, 13)}
<rect x="36" y="146" width="184" height="74" rx="18" fill="#1d2327"/>
${bar(60, 158, 136, 9, '#3858e9')}
<circle cx="190" cy="194" r="10" fill="#4ade80"/>
</svg>`;

const banner = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1544 500" font-family="Segoe UI, system-ui, sans-serif">
<rect width="1544" height="500" fill="#3858e9"/><rect y="420" width="1544" height="80" fill="#2c46b8"/>
<text x="96" y="212" font-size="64" font-weight="700" fill="#fff">Print new orders</text>
<text x="96" y="268" font-size="34" fill="#fff">on the thermal printer you already have</text>
<g transform="rotate(180 1010 190)">${paper(860, 32, 300, 316, 14, 14)}</g>
${bar(900, 84, 220, 18, '#1d2327')}${bar(950, 116, 120, 12, '#a7aaad')}
<path d="M892 152 H1128" stroke="#a7aaad" stroke-width="3" stroke-dasharray="9 7"/>
${bar(892, 176, 150, 12)}${bar(1082, 176, 46, 12)}${bar(892, 204, 110, 12)}${bar(1082, 204, 46, 12)}${bar(892, 232, 164, 12)}${bar(1082, 232, 46, 12)}
<path d="M892 264 H1128" stroke="#a7aaad" stroke-width="3" stroke-dasharray="9 7"/>
${bar(892, 288, 84, 18, '#1d2327')}${bar(1050, 288, 78, 18, '#1d2327')}
<rect x="800" y="338" width="420" height="124" rx="26" fill="#1d2327"/>${bar(840, 354, 340, 12, '#3858e9')}<circle cx="1174" cy="418" r="11" fill="#4ade80"/>
<rect x="1240" y="96" width="256" height="136" rx="8" fill="#fff"/>
<circle cx="1272" cy="140" r="11" fill="#007017"/><text x="1296" y="150" font-size="28" font-weight="600" fill="#1d2327">Connected</text>
<text x="1262" y="198" font-size="22" fill="#007017">#1042 ✓ Sent</text>
</svg>`;

writeFileSync(`${OUT}/icon.svg`, icon);
const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, svg, width, height] of [
	['icon-128x128', icon, 128, 128], ['icon-256x256', icon, 256, 256],
	['banner-772x250', banner, 772, 250], ['banner-1544x500', banner, 1544, 500],
]) {
	const page = await browser.newPage({ viewport: { width, height } });
	await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${width}px;height:${height}px}</style>${svg}`);
	await page.screenshot({ path: `${OUT}/${name}.png`, omitBackground: true });
	await page.close();
}
await browser.close();
