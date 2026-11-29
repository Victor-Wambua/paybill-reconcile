// Renders the PNG icons and the social preview image from SVG and HTML in this folder, with the same browser the tests use.
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const svg = readFileSync(new URL('../public/icons/icon.svg', import.meta.url), 'utf8');
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
const page = await browser.newPage();

async function icon(size, file, padding = 0, bg = '#1f3a5f') {
  await page.setViewportSize({ width: size, height: size });
  const inner = size - padding * 2;
  await page.setContent(
    `<body style="margin:0;background:${bg}"><div style="width:${size}px;height:${size}px;display:grid;place-items:center"><div style="width:${inner}px;height:${inner}px">${svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></div></body>`,
  );
  writeFileSync(
    new URL(`../public/icons/${file}`, import.meta.url),
    await page.screenshot({ type: 'png' }),
  );
}
await icon(192, 'icon-192.png');
await icon(512, 'icon-512.png');
await icon(512, 'icon-maskable-512.png', 96);
await icon(180, 'apple-touch-icon.png');

// Social preview: 1280 x 640, flat colours, the proof table as the picture.
await page.setViewportSize({ width: 1280, height: 640 });
await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:0;width:1280px;height:640px;background:#f6f2e9;color:#1c2430;font-family:'Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;position:relative;overflow:hidden">
<div style="position:absolute;left:84px;top:0;bottom:0;width:2px;background:#b64a40"></div>
<div style="position:absolute;left:120px;top:70px;right:80px">
  <div style="font:600 22px system-ui,sans-serif;letter-spacing:.14em;text-transform:uppercase;color:#444f5e">Statement reconciliation</div>
  <div style="font-size:92px;font-weight:700;line-height:1.02;margin-top:18px">Paybill<br>Reconcile</div>
  <div style="font:400 30px/1.35 system-ui,sans-serif;color:#444f5e;margin-top:26px;max-width:470px">Match a paybill statement to what customers owe. Every match explained. Nothing leaves your browser.</div>
</div>
<table style="position:absolute;right:80px;top:96px;width:520px;border-collapse:collapse;font:500 26px ui-monospace,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums">
  <tr><td style="padding:14px 0;border-bottom:1px solid #b9ae94;font-family:system-ui,sans-serif;font-size:24px">Matched on their own</td><td style="text-align:right;border-bottom:1px solid #b9ae94">5,875,000</td></tr>
  <tr><td style="padding:14px 0;border-bottom:1px solid #b9ae94;font-family:system-ui,sans-serif;font-size:24px">Matched after review</td><td style="text-align:right;border-bottom:1px solid #b9ae94">1,203,500</td></tr>
  <tr><td style="padding:14px 0;border-bottom:1px solid #b9ae94;font-family:system-ui,sans-serif;font-size:24px">Parked</td><td style="text-align:right;border-bottom:1px solid #b9ae94">46,000</td></tr>
  <tr><td style="padding:14px 0;border-bottom:1px solid #b9ae94;font-family:system-ui,sans-serif;font-size:24px">Awaiting a decision</td><td style="text-align:right;border-bottom:1px solid #b9ae94">918,500</td></tr>
  <tr><td style="padding:14px 0;border-bottom:1px solid #b9ae94;font-family:system-ui,sans-serif;font-size:24px">Excluded</td><td style="text-align:right;border-bottom:1px solid #b9ae94">-72,245</td></tr>
  <tr><td style="padding:18px 0;border-top:2px solid #1c2430;border-bottom:6px double #1c2430;font-weight:700;font-family:'Iowan Old Style',Georgia,serif;font-size:30px">Statement total</td><td style="text-align:right;border-top:2px solid #1c2430;border-bottom:6px double #1c2430;font-weight:700;font-size:30px">7,970,755</td></tr>
</table>
<div style="position:absolute;right:80px;bottom:56px;font:600 22px system-ui,sans-serif;color:#444f5e">Synthetic, illustrative figures. Runs in the browser.</div>
</body>`);
writeFileSync(
  new URL('../public/social-preview.png', import.meta.url),
  await page.screenshot({ type: 'png' }),
);
await browser.close();
console.log('icons and social preview written');
