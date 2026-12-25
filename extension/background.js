import { saveShot } from './store.js';

// 浏览器限制 captureVisibleTab 每秒最多 2 次
const SHOT_INTERVAL_MS = 600;
const SETTLE_MS = 150;

const jobs = new Map(); // tabId -> { cancelled }
let lastShotAt = 0;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

chrome.action.onClicked.addListener((tab) => {
  const job = jobs.get(tab.id);
  if (job) job.cancelled = true; // 截图中再点一次 = 取消
  else captureFullPage(tab);
});

async function inPage(tabId, method, ...args) {
  const [{ result, error }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (m, a) => window.__fullPageShot[m](...a),
    args: [method, args],
  });
  if (error) throw new Error(error.message ?? String(error));
  return result;
}

// 滚动位置序列；相邻两屏重叠 2px，避免缩放取整造成细缝
function positions(total, view) {
  const list = [];
  const end = Math.max(0, total - view);
  const step = Math.max(1, Math.floor(view) - 2);
  for (let p = 0; p < end; p += step) list.push(p);
  list.push(end);
  return list;
}

async function assertStillActive(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.active) throw new Error('tab-switched');
}

async function shoot(tab) {
  for (let attempt = 0; ; attempt++) {
    await sleep(Math.max(0, lastShotAt + SHOT_INTERVAL_MS - Date.now()));
    await assertStillActive(tab.id);
    try {
      lastShotAt = Date.now();
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      await assertStillActive(tab.id);
      return await (await fetch(dataUrl)).blob();
    } catch (e) {
      if (attempt >= 3 || !/MAX_CAPTURE|quota/i.test(e.message)) throw e;
      await sleep(1000);
    }
  }
}

function badge(tabId, text) {
  chrome.action.setBadgeBackgroundColor({ color: '#2563eb' });
  return chrome.action.setBadgeText({ tabId, text }).catch(() => {});
}

function explain(error) {
  const m = error.message ?? String(error);
  if (m === 'tab-switched') return '截图过程中切换了标签页，已停止。请停留在要截图的页面直到完成。';
  if (m === 'page-restored' || /__fullPageShot|No tab with id|Frame .*removed/i.test(m)) {
    return '截图过程中页面刷新、跳转或关闭了，请重新截图。';
  }
  if (/chrome:\/\/|edge:\/\/|gallery cannot be scripted|extensions gallery|Cannot access|cannot be scripted|error page/i.test(m)) {
    return '浏览器不允许扩展截取这个页面（如 edge:// 设置页、新标签页、扩展商店、内置 PDF 阅读器）。如果是本地 file:// 文件，请在扩展详情里打开“允许访问文件 URL”。';
  }
  return `截图失败：${m}`;
}

async function captureFullPage(tab) {
  const job = { cancelled: false };
  jobs.set(tab.id, job);
  let resultQuery = null;
  try {
    await badge(tab.id, '…');
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    const info = await inPage(tab.id, 'prepare');

    const xs = positions(info.contentWidth, info.rect.width);
    const ys = positions(info.contentHeight, info.rect.height);
    const frames = [];
    for (const [row, y] of ys.entries()) {
      for (const [col, x] of xs.entries()) {
        if (job.cancelled) return;
        const first = row === 0 && col === 0;
        const bottom = row === ys.length - 1 && col === 0;
        const pos = await inPage(tab.id, 'goto', x, y, first, bottom);
        await sleep(SETTLE_MS);
        frames.push({ x: pos.x, y: pos.y, last: row === ys.length - 1, blob: await shoot(tab) });
        await badge(tab.id, `${Math.round((frames.length / (xs.length * ys.length)) * 100)}%`);
      }
    }

    const id = crypto.randomUUID();
    await saveShot({ id, createdAt: Date.now(), info, frames });
    resultQuery = `id=${id}`;
  } catch (e) {
    console.warn(e);
    resultQuery = `error=${encodeURIComponent(explain(e))}`;
  } finally {
    await inPage(tab.id, 'restore').catch(() => {});
    await badge(tab.id, '');
    jobs.delete(tab.id);
    if (resultQuery) {
      await chrome.tabs.create({
        url: `result.html?${resultQuery}`,
        index: tab.index + 1,
        windowId: tab.windowId,
      });
    }
  }
}
