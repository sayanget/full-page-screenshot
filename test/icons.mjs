// 从一份 SVG 生成扩展图标：node icons.mjs
import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import { executablePath } from './browser.mjs';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="100%" height="100%">
  <rect width="128" height="128" rx="28" fill="#2563eb"/>
  <g fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round">
    <path d="M22 40V22h18M88 22h18v18M106 88v18H88M40 106H22V88"/>
    <path d="M64 40v46M46 70l18 18 18-18"/>
  </g>
</svg>`;

const browser = await chromium.launch({ executablePath });
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;width:100%;height:100%}svg{display:block}</style>${svg}`);
  await page.screenshot({
    path: fileURLToPath(new URL(`../extension/icons/${size}.png`, import.meta.url)),
    omitBackground: true,
  });
}
await browser.close();
