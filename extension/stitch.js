// 把一屏屏截图拼成长图。超出画布上限时自动分成多张。
const MAX_SIDE = 30000;
const MAX_AREA = 250_000_000;

export async function stitch({ info, frames }) {
  const bitmaps = await Promise.all(frames.map((f) => createImageBitmap(f.blob)));
  const { rect, inner, viewportWidth: vw } = info;
  const first = bitmaps[0];
  // innerWidth 是取整值，直接相除在长页面上会累积偏差，优先用 devicePixelRatio
  const measured = first.width / vw;
  const scale = Math.abs(measured - info.scale) < 0.02 ? info.scale : measured;
  const px = (v) => Math.round(v * scale);

  const extent = (shotSize, view, content) =>
    !inner && content !== view ? px(content) : shotSize + px(content) - px(view);
  const width = extent(first.width, rect.width, info.contentWidth);
  const height = extent(first.height, rect.height, info.contentHeight);

  // 每个 tile：源图区域 (sx, sy, w, h) 画到长图的 (dx, dy)
  const tiles = [];
  const add = (bitmap, sx, sy, w, h, dx, dy) => {
    if (w > 0 && h > 0) tiles.push({ bitmap, sx, sy, w, h, dx, dy });
  };
  frames.forEach((f, i) => {
    const bmp = bitmaps[i];
    if (i === 0) {
      // 首屏连同滚动区域以外的顶栏、侧栏一起保留
      const h = inner && frames.length > 1 ? px(rect.top + rect.height) : bmp.height;
      add(bmp, 0, 0, bmp.width, h, 0, 0);
    } else {
      add(bmp, px(rect.left), px(rect.top), px(rect.width), px(rect.height),
        px(rect.left + f.x), px(rect.top + f.y));
    }
    if (inner && f.last && frames.length > 1) {
      const sy = px(rect.top + rect.height);
      add(bmp, 0, sy, bmp.width, bmp.height - sy, 0, px(rect.top + info.contentHeight));
    }
  });

  const partHeight = Math.min(MAX_SIDE, Math.floor(MAX_AREA / width));
  const parts = [];
  for (let top = 0; top < height; top += partHeight) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.min(partHeight, height - top);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = info.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const t of tiles) {
      if (t.dy + t.h <= top || t.dy >= top + canvas.height) continue;
      ctx.drawImage(t.bitmap, t.sx, t.sy, t.w, t.h, t.dx, t.dy - top, t.w, t.h);
    }
    parts.push(canvas);
  }
  bitmaps.forEach((b) => b.close());
  return parts;
}
