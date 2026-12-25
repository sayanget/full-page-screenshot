// 测试页面：每 100px 一条色带，颜色能反推出它应该在长图里的位置。
import { createServer } from 'node:http';

export const BAND = 100;
export const color = (i) => [(i * 37) % 200 + 30, (i * 91) % 200 + 30, (i * 53) % 200 + 30];
const bands = (n, extra = '') =>
  Array.from({ length: n }, (_, i) =>
    `<div style="height:${BAND}px;background:rgb(${color(i)});font:32px sans-serif;padding-left:20px;${extra}">第 ${i} 段</div>`).join('');

const base = '<!doctype html><meta charset="utf-8"><style>body{margin:0}</style>';

const pages = {
  // 整页滚动 + 固定顶栏 + 固定底栏 + 吸顶标题 + 滚到才出现的固定按钮 + Shadow DOM 固定条 + 懒加载图 + 平滑滚动
  '/long': `${base}<title>长页面 测试/标题</title>
    <style>html{scroll-behavior:smooth;scroll-snap-type:y proximity}</style>
    <div id="head" style="z-index:10;position:fixed;top:0;left:0;right:0;height:60px;background:rgb(0,0,0)"></div>
    <div id="foot" style="z-index:10;position:fixed;bottom:0;left:0;right:0;height:40px;background:rgb(255,0,255)"></div>
    <div id="top-btn" style="z-index:10;display:none;position:fixed;right:0;bottom:60px;width:80px;height:80px;background:rgb(0,255,255)"></div>
    <div id="host"></div>
    <div style="position:relative">
      <div id="sticky" style="position:sticky;top:60px;height:0;z-index:2"><div style="position:absolute;left:300px;top:1010px;width:100px;height:50px;background:rgb(255,255,0)"></div></div>
      ${bands(50)}
      <img loading="lazy" src="/lazy.svg" style="position:absolute;left:500px;top:4510px;width:100px;height:50px">
    </div>
    <script>
      addEventListener('scroll', () => { document.getElementById('top-btn').style.display = scrollY > 500 ? 'block' : 'none'; });
      host.attachShadow({mode:'open'}).innerHTML = '<div style="z-index:10;position:fixed;top:100px;left:0;width:50px;height:50px;background:rgb(255,128,0)"></div>';
    </script>`,
  // 内部区域滚动
  '/inner': `${base}<title>内部滚动</title>
    <style>html,body{height:100%;overflow:hidden}body{display:flex;flex-direction:column}</style>
    <div style="height:80px;flex:none;background:rgb(0,0,0)"></div>
    <div style="flex:1;display:flex;min-height:0">
      <div style="width:200px;background:rgb(0,0,255)"></div>
      <div id="scroller" style="flex:1;overflow:auto">${bands(30)}</div>
    </div>
    <div style="height:50px;flex:none;background:rgb(255,0,255)"></div>`,
  // 整个应用套在固定定位的外壳里（常见于网页应用）
  '/shell': `${base}<title>应用外壳</title>
    <div style="position:fixed;inset:0;display:flex;flex-direction:column">
      <div style="height:80px;flex:none;background:rgb(0,0,0)"></div>
      <div id="scroller" style="flex:1;overflow:auto">${bands(30)}</div>
    </div>`,
  // 横向也超出屏幕
  '/wide': `${base}<title>宽页面</title><div style="width:2400px">${bands(20)}
    <div style="position:absolute;left:2300px;top:0;width:100px;height:2000px;background:rgb(255,255,0)"></div></div>`,
  '/short': `${base}<title>短页面</title>${bands(3)}`,
  // 超过单张画布上限
  '/huge': `${base}<title>超长页面</title>${bands(320)}`,
  '/endless': `${base}<title>无限滚动</title><div id="list">${bands(20)}</div>
    <script>addEventListener('scroll', () => {
      if (scrollY + innerHeight > document.body.scrollHeight - 200) list.insertAdjacentHTML('beforeend', '<div style="height:2000px;background:#ccc"></div>');
    });</script>`,
};

export function serve() {
  const server = createServer((req, res) => {
    if (req.url === '/lazy.svg') {
      res.writeHead(200, { 'content-type': 'image/svg+xml' });
      return setTimeout(() => res.end('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect width="100" height="50" fill="rgb(0,255,0)"/></svg>'), 500);
    }
    res.writeHead(pages[req.url] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' });
    res.end(pages[req.url] ?? '');
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, origin: `http://127.0.0.1:${server.address().port}` })));
}
