// 端到端测试：在真实浏览器里加载扩展，截图后逐像素核对长图。  npm test
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync, appendFileSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { executablePath } from './browser.mjs';
import { serve, color, BAND } from './fixtures.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = join(here, 'out');
mkdirSync(out, { recursive: true });

// 测试副本：自动化无法点工具栏图标，所以给副本加站点权限、暴露入口函数。
// 正式版靠点击图标授予的 activeTab，见 activetab.mjs。
const ext = mkdtempSync(join(tmpdir(), 'fps-ext-'));
cpSync(join(here, '../extension'), ext, { recursive: true });
const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
manifest.host_permissions = ['<all_urls>'];
writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest));
appendFileSync(join(ext, 'background.js'), '\nglobalThis.captureFullPage = captureFullPage;\nglobalThis.jobs = jobs;\n');

const VW = 1000;
const VH = 700;
const { server, origin } = await serve();
const only = process.argv[2];
let failures = 0;

async function withBrowser(scale, fn) {
  const profile = mkdtempSync(join(tmpdir(), 'fps-profile-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    viewport: null,
    args: [
      `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
      `--force-device-scale-factor=${scale}`, `--window-size=${VW},${VH}`,
    ],
  });
  try {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await fn(context, sw);
  } finally {
    await context.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

async function open(context, path) {
  const page = context.pages()[0];
  await page.goto(origin + path);
  await page.bringToFront();
  return page;
}

// 触发截图，返回结果页和长图像素
async function capture(context, sw, name) {
  const opened = context.waitForEvent('page', { timeout: 120_000 });
  await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    globalThis.captureFullPage(tab);
  });
  const result = await opened;
  await result.waitForFunction(() => {
    const s = document.getElementById('status');
    return s && (s.className === 'error' || s.textContent !== '正在拼接…');
  }, null, { timeout: 60_000 });
  const status = await result.textContent('#status');
  const sources = await result.$$eval('#parts img', (imgs) => imgs.map((i) => i.src));
  const images = [];
  for (const [i, src] of sources.entries()) {
    const base64 = await result.evaluate(async (u) => {
      const blob = await (await fetch(u)).blob();
      return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result.split(',')[1]); f.readAsDataURL(blob); });
    }, src);
    const buffer = Buffer.from(base64, 'base64');
    writeFileSync(join(out, `${name}${sources.length > 1 ? `_${i + 1}` : ''}.png`), buffer);
    images.push(PNG.sync.read(buffer));
  }
  return { result, status, images };
}

const pixel = (img, x, y) => {
  const o = (Math.round(y) * img.width + Math.round(x)) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2]];
};
function expectColor(img, x, y, rgb, what) {
  const got = pixel(img, x, y);
  assert.ok(got.every((v, i) => Math.abs(v - rgb[i]) <= 3), `${what} (${x},${y}) 应为 ${rgb}，实际 ${got}`);
}
// 某颜色在一列上出现的全部行范围
function runs(img, x, rgb) {
  const list = [];
  for (let y = 0; y < img.height; y++) {
    if (!pixel(img, x, y).every((v, i) => Math.abs(v - rgb[i]) <= 3)) continue;
    const last = list.at(-1);
    if (last && last[1] === y) last[1] = y + 1;
    else list.push([y, y + 1]);
  }
  return list;
}

async function test(name, scale, fn) {
  if (only && !name.includes(only)) return;
  const started = Date.now();
  try {
    await withBrowser(scale, fn);
    console.log(`✔ ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  } catch (e) {
    failures++;
    console.log(`✘ ${name}\n  ${e.stack}`);
  }
}

for (const scale of [1, 1.5]) {
  await test(`长页面：固定/吸顶元素只出现一次，缩放 ${scale}`, scale, async (context, sw) => {
    const page = await open(context, '/long');
    await page.evaluate(() => scrollTo({ top: 1234, behavior: 'instant' }));
    const before = await page.evaluate(() => [scrollY, innerWidth, innerHeight]);
    const { images: [img, ...rest], status } = await capture(context, sw, `long@${scale}`);
    assert.equal(rest.length, 0, status);
    const [, vw] = before;
    assert.equal(img.width, Math.round(vw * scale));
    assert.ok(Math.abs(img.height - 50 * BAND * scale) <= 1, `高度 ${img.height}`);
    const s = (v) => v * scale;
    // 每一段都在正确位置（取样点避开固定元素）
    for (let i = 0; i < 50; i++) {
      expectColor(img, s(700), s(i * BAND + 75), i === 49 ? [255, 0, 255] : color(i), `第 ${i} 段`);
      if (i > 0) expectColor(img, s(700), s(i * BAND + 2), color(i), `第 ${i} 段顶部`);
    }
    const near = (actual, expected, what) => {
      assert.equal(actual.length, expected.length, `${what} 出现 ${JSON.stringify(actual)}，应为 ${JSON.stringify(expected)}`);
      actual.forEach((r, i) => r.forEach((v, j) => assert.ok(Math.abs(v - s(expected[i][j])) <= 2, `${what} ${JSON.stringify(actual)}`)));
    };
    near(runs(img, s(700), [0, 0, 0]), [[0, 60]], '固定顶栏');
    near(runs(img, s(700), [255, 0, 255]), [[4960, 5000]], '固定底栏');
    near(runs(img, s(25), [255, 128, 0]), [[100, 150]], 'Shadow DOM 固定条');
    near(runs(img, s(350), [255, 255, 0]), [[1010, 1060]], '吸顶元素');
    near(runs(img, s(550), [0, 255, 0]), [[4510, 4560]], '懒加载图片');
    assert.ok(runs(img, s(vw - 40), [0, 255, 255]).length <= 1, '返回顶部按钮最多出现一次');
    // 页面恢复原样
    const after = await page.evaluate(() => [scrollY, innerWidth, innerHeight]);
    assert.deepEqual(after, before);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('#head,#foot,#top-btn,#sticky')]
      .map((e) => e.style.opacity + e.style.position).join('|')), 'fixed|fixed|fixed|sticky');
    assert.equal(await page.evaluate(() => document.querySelectorAll('style').length), 2);
  });
}

await test('内部滚动区域：展开全部内容，保留顶栏侧栏底栏', 1.25, async (context, sw) => {
  const page = await open(context, '/inner');
  await page.evaluate(() => (document.getElementById('scroller').scrollTop = 500));
  const [vw, vh] = await page.evaluate(() => [innerWidth, innerHeight]);
  const { images: [img] } = await capture(context, sw, 'inner');
  const s = (v) => v * 1.25;
  const total = 80 + 30 * BAND + 50;
  assert.ok(Math.abs(img.height - s(total)) <= 1, `高度 ${img.height}，应为 ${s(total)}`);
  assert.ok(Math.abs(img.width - s(vw)) <= 1);
  for (let i = 0; i < 30; i++) expectColor(img, s(700), s(80 + i * BAND + 75), color(i), `第 ${i} 段`);
  expectColor(img, s(700), s(40), [0, 0, 0], '顶栏');
  expectColor(img, s(100), s(vh - 100), [0, 0, 255], '侧栏');
  expectColor(img, s(100), s(total - 25), [255, 0, 255], '底栏');
  assert.equal(runs(img, s(700), [255, 0, 255]).length, 1, '底栏只出现一次');
  assert.equal(await page.evaluate(() => document.getElementById('scroller').scrollTop), 500);
});

await test('固定定位外壳里的应用不会截成空白', 1, async (context, sw) => {
  await open(context, '/shell');
  const { images: [img] } = await capture(context, sw, 'shell');
  assert.equal(img.height, 80 + 30 * BAND);
  for (let i = 0; i < 30; i++) expectColor(img, 700, 80 + i * BAND + 75, color(i), `第 ${i} 段`);
});

await test('横向超宽页面', 1, async (context, sw) => {
  await open(context, '/wide');
  const { images: [img] } = await capture(context, sw, 'wide');
  assert.equal(img.width, 2400);
  assert.equal(img.height, 20 * BAND);
  for (let i = 0; i < 20; i++) {
    for (const x of [700, 1500, 2200]) expectColor(img, x, i * BAND + 75, color(i), `第 ${i} 段`);
    expectColor(img, 2350, i * BAND + 75, [255, 255, 0], '最右侧');
  }
});

await test('不足一屏的页面', 1, async (context, sw) => {
  const page = await open(context, '/short');
  const vh = await page.evaluate(() => innerHeight);
  const { images: [img] } = await capture(context, sw, 'short');
  assert.equal(img.height, vh);
  expectColor(img, 500, 250, color(2), '第 2 段');
});

await test('超长页面分成两张（耗时超过 30 秒）', 1, async (context, sw) => {
  await open(context, '/huge');
  const { images, status } = await capture(context, sw, 'huge');
  assert.equal(images.length, 2, status);
  assert.equal(images[0].height + images[1].height, 320 * BAND);
  assert.match(status, /分成了 2 张/);
  expectColor(images[1], 500, 319 * BAND - images[0].height + 75, color(319), '最后一段');
});

await test('无限滚动页面会停下来', 1, async (context, sw) => {
  const page = await open(context, '/endless');
  const vh = await page.evaluate(() => innerHeight);
  const { images, status } = await capture(context, sw, 'endless');
  const height = images.reduce((h, i) => h + i.height, 0);
  assert.ok(height <= 80 * vh, `高度 ${height}`);
  assert.match(status, /无限滚动/);
});

await test('切换标签页会中止并恢复页面', 1, async (context, sw) => {
  const page = await open(context, '/long');
  await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    globalThis.captureFullPage(tab);
  });
  await page.waitForTimeout(1500);
  const other = await context.newPage();
  await other.goto(`${origin}/short`);
  const isResult = (p) => p.url().includes('result.html');
  const result = context.pages().find(isResult) ?? (await context.waitForEvent('page', { predicate: isResult, timeout: 30_000 }));
  await result.waitForSelector('#status.error');
  assert.match(await result.textContent('#status'), /切换了标签页/);
  assert.equal(await page.evaluate(() => document.getElementById('head').style.opacity), '');
});

await test('截图中再点一次图标 = 取消', 1, async (context, sw) => {
  const page = await open(context, '/long');
  await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    globalThis.captureFullPage(tab);
    await new Promise((r) => setTimeout(r, 2500));
    for (const job of globalThis.jobs.values()) job.cancelled = true;
    while (globalThis.jobs.size) await new Promise((r) => setTimeout(r, 100));
  });
  await page.waitForTimeout(500);
  assert.deepEqual(context.pages().map((p) => p.url()), [`${origin}/long`], '取消后不应打开结果页');
  assert.equal(await page.evaluate(() => document.getElementById('head').style.opacity), '');
  assert.equal(await page.evaluate(() => document.querySelectorAll('style').length), 2);
});

await test('不允许截图的页面给出说明', 1, async (context, sw) => {
  const page = context.pages()[0];
  await page.goto('chrome://version');
  await page.bringToFront();
  const { status, images } = await capture(context, sw, 'restricted');
  assert.equal(images.length, 0);
  assert.match(status, /不允许扩展截取/);
});

await test('结果页下载 PNG / JPG、复制', 1, async (context, sw) => {
  await open(context, '/short');
  const commands = await sw.evaluate(() => chrome.commands.getAll());
  assert.equal(commands.find((c) => c.name === '_execute_action')?.shortcut, 'Alt+Shift+S');
  const { result } = await capture(context, sw, 'short-ui');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  for (const [label, ext2, magic] of [['下载 PNG', 'png', '89504e47'], ['下载 JPG', 'jpg', 'ffd8ff']]) {
    const [download] = await Promise.all([result.waitForEvent('download'), result.click(`text=${label}`)]);
    assert.match(download.suggestedFilename(), new RegExp(`^短页面_\\d{8}-\\d{6}\\.${ext2}$`));
    assert.ok(readFileSync(await download.path()).toString('hex').startsWith(magic));
  }
  await result.click('text=复制');
  await result.waitForSelector('text=已复制', { timeout: 5000 });
  await result.screenshot({ path: join(out, 'result-page.png') });
});

server.close();
rmSync(ext, { recursive: true, force: true });
console.log(failures ? `${failures} 项失败` : '全部通过');
process.exit(failures ? 1 : 0);
