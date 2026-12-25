import { loadShot } from './store.js';
import { stitch } from './stitch.js';

const status = document.getElementById('status');
const query = new URLSearchParams(location.search);

function fail(message) {
  status.textContent = message;
  status.className = 'error';
}

function fileName(info, createdAt, index, total, ext) {
  const d = new Date(createdAt);
  const p = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  const title = (info.title || new URL(info.url).hostname || '网页')
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
    .trim()
    .slice(0, 60);
  const part = total > 1 ? `_${index + 1}` : '';
  return `${title}_${stamp}${part}.${ext}`;
}

const toBlob = (canvas, type, quality) =>
  new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('图片太大，编码失败'))), type, quality));

function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

function button(label, onClick, primary) {
  const b = document.createElement('button');
  b.textContent = label;
  if (primary) b.className = 'primary';
  b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      await onClick();
    } catch (e) {
      fail(`${label}失败：${e.message}`);
    }
    b.disabled = false;
  });
  return b;
}

async function render() {
  if (query.has('error')) return fail(query.get('error'));
  const shot = await loadShot(query.get('id'));
  if (!shot) return fail('这张截图已经不在缓存里了（只保留最近 3 次），请重新截图。');

  const { info, createdAt } = shot;
  document.getElementById('title').textContent = info.title || info.url;
  document.title = `截图 · ${info.title || info.url}`;

  const canvases = await stitch(shot);
  for (const [i, canvas] of canvases.entries()) {
    const png = await toBlob(canvas, 'image/png');
    const name = (ext) => fileName(info, createdAt, i, canvases.length, ext);

    const bar = document.createElement('div');
    bar.className = 'bar';
    const meta = document.createElement('span');
    const size = png.size > 1048576 ? `${(png.size / 1048576).toFixed(1)} MB` : `${Math.ceil(png.size / 1024)} KB`;
    meta.textContent = `${canvas.width} × ${canvas.height} · ${size}`;

    const copy = button('复制', async () => {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      copy.textContent = '已复制';
      setTimeout(() => (copy.textContent = '复制'), 1500);
    });
    bar.append(
      meta,
      copy,
      button('下载 JPG', async () => save(await toBlob(canvas, 'image/jpeg', 0.92), name('jpg'))),
      button('下载 PNG', () => save(png, name('png')), true),
    );

    const img = document.createElement('img');
    img.src = URL.createObjectURL(png);
    img.alt = '网页截图';
    img.addEventListener('click', () => img.classList.toggle('full'));
    document.getElementById('parts').append(bar, img);
  }

  const notes = [];
  if (canvases.length > 1) notes.push(`页面很长，分成了 ${canvases.length} 张`);
  if (info.truncated) notes.push('页面超过 80 屏（可能是无限滚动），只截了前 80 屏');
  status.textContent = notes.join('；') || '点图片可切换原始大小';
}

render().catch((e) => fail(`生成截图失败：${e.message}`));
