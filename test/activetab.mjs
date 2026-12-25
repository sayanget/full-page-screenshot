// 用未改权限的正式版扩展，走“点工具栏图标”的真实路径（只靠 activeTab）。
//   node activetab.mjs [浏览器路径] [网址...]
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executablePath } from './browser.mjs';
import { serve } from './fixtures.mjs';

const PORT = 9347;
const ext = fileURLToPath(new URL('../extension', import.meta.url));
const out = fileURLToPath(new URL('./out', import.meta.url));
mkdirSync(out, { recursive: true });
const [browserPath = executablePath, ...urls] = process.argv.slice(2);
const { server, origin } = await serve();
const context = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), 'fps-at-')), {
  executablePath: browserPath,
  viewport: null,
  args: [
    `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
    '--enable-unsafe-extension-debugging', `--remote-debugging-port=${PORT}`,
    '--force-device-scale-factor=1.25', '--window-size=1280,800',
  ],
  ignoreDefaultArgs: ['--disable-extensions'],
});
let failed = false;
try {
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 15_000 }));
  const extensionId = new URL(sw.url()).host;
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((r) => (socket.onopen = r));
  let seq = 0;
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const listen = ({ data }) => {
        const msg = JSON.parse(data);
        if (msg.id !== id) return;
        socket.removeEventListener('message', listen);
        msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
      };
      socket.addEventListener('message', listen);
      socket.send(JSON.stringify({ id, method, params }));
    });

  for (const [i, url] of (urls.length ? urls : [`${origin}/long`]).entries()) {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
    await page.bringToFront();
    const { targetInfos } = await cdp('Target.getTargets', { filter: [{ type: 'tab' }] });
    const target = targetInfos.find((t) => t.url === page.url());
    const started = Date.now();
    const opened = context.waitForEvent('page', { predicate: () => true, timeout: 150_000 });
    await cdp('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
    const result = await opened;
    await result.waitForFunction(() => {
      const s = document.getElementById('status');
      return s && (s.className === 'error' || s.textContent !== '正在拼接…');
    }, null, { timeout: 60_000 });
    const status = await result.textContent('#status');
    const meta = await result.$$eval('.bar span', (e) => e.map((x) => x.textContent));
    const data = await result.$$eval('#parts img', (imgs) => Promise.all(imgs.map(async (img) => {
      const blob = await (await fetch(img.src)).blob();
      return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); });
    })));
    data.forEach((d, j) => writeFileSync(join(out, `real${i}_${j}.png`), Buffer.from(d, 'base64')));
    failed ||= !data.length;
    console.log(url, `→ ${meta.join(' | ') || '无图片'}；${status}（${((Date.now() - started) / 1000).toFixed(1)}s）`);
    await result.screenshot({ path: join(out, `page${i}.png`) });
    await result.close();
    await page.close();
  }
  socket.close();
} catch (e) {
  failed = true;
  console.log(e.message);
} finally {
  await context.close();
  server.close();
}
process.exit(failed ? 1 : 0);
