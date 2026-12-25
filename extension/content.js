// 注入到被截图页面里：负责滚动、处理固定/吸顶元素，结束后把页面恢复原样。
(() => {
  if (window.__fullPageShot) return;

  const MAX_SCREENS = 80; // 无限滚动页面的上限
  const WATCHDOG_MS = 20000; // 后台意外中断时，页面自己恢复

  let state = null;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const nextPaint = () =>
    Promise.race([
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
      sleep(300),
    ]);

  // 遍历全部元素，包括开放的 Shadow DOM
  function* allElements(root) {
    for (const el of root.querySelectorAll('*')) {
      yield el;
      if (el.shadowRoot) yield* allElements(el.shadowRoot);
    }
  }

  // 改内联样式并记下原值
  function override(el, prop, value) {
    let props = state.overrides.get(el);
    if (!props) state.overrides.set(el, (props = new Map()));
    if (!props.has(prop)) {
      props.set(prop, [el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
    }
    el.style.setProperty(prop, value, 'important');
  }

  function revert(el, prop) {
    const saved = state.overrides.get(el)?.get(prop);
    if (!saved) return;
    if (saved[0]) el.style.setProperty(prop, saved[0], saved[1]);
    else el.style.removeProperty(prop);
    state.overrides.get(el).delete(prop);
  }

  // 有些页面不是整页滚动，而是某个内部区域在滚动（常见于后台、文档、聊天类网站）
  function findScroller() {
    jump(window, 0, 1e7);
    const windowRange = window.scrollY;
    jump(window, 0, 0);
    if (windowRange > 100) return null;

    let best = null;
    let bestArea = innerWidth * innerHeight * 0.4;
    for (const el of allElements(document)) {
      if (el.scrollHeight - el.clientHeight <= Math.max(50, windowRange)) continue;
      if (!/(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY)) continue;
      const b = el.getBoundingClientRect();
      const w = Math.min(b.right, innerWidth) - Math.max(b.left, 0);
      const h = Math.min(b.bottom, innerHeight) - Math.max(b.top, 0);
      if (w > 0 && h > 0 && w * h > bestArea) {
        best = el;
        bestArea = w * h;
      }
    }
    return best;
  }

  // 内部滚动区域在视口里实际可见的矩形；整页滚动时就是视口本身
  function viewRect() {
    const el = state.scroller;
    if (!el) return { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const b = el.getBoundingClientRect();
    const cs = getComputedStyle(el); // 滚动条已隐藏，减掉边框就是可视区
    const x0 = b.left + el.clientLeft;
    const y0 = b.top + el.clientTop;
    const left = Math.max(0, x0);
    const top = Math.max(0, y0);
    return {
      left,
      top,
      width: Math.min(innerWidth, b.right - parseFloat(cs.borderRightWidth)) - left,
      height: Math.min(innerHeight, b.bottom - parseFloat(cs.borderBottomWidth)) - top,
    };
  }

  // behavior: 'instant' 盖过网页自带的平滑滚动
  const jump = (target, left, top) => target.scrollTo({ left, top, behavior: 'instant' });

  function scrollToPos(x, y) {
    jump(state.scroller ?? window, x, y);
  }

  function scrollPos() {
    return state.scroller
      ? { x: state.scroller.scrollLeft, y: state.scroller.scrollTop }
      : { x: window.scrollX, y: window.scrollY };
  }

  // el 是否包着滚动区域（穿过 Shadow DOM 向上找）
  function wraps(el, node) {
    for (; node; node = node.parentNode ?? node.host) if (node === el) return true;
    return false;
  }

  // 固定元素只在首屏（顶部类）或末屏（底部类）出现一次，避免每一屏都重复
  function handleOverlays(showTop, showBottom) {
    for (const el of allElements(document)) {
      const position = getComputedStyle(el).position;
      if (position === 'sticky') {
        // 吸顶元素放回它在文档里的原位置
        override(el, 'position', 'relative');
        for (const side of ['top', 'right', 'bottom', 'left']) override(el, side, 'auto');
      } else if (position === 'fixed' && !state.fixed.has(el) && !wraps(el, state.scroller)) {
        const b = el.getBoundingClientRect();
        const atBottom = b.height < innerHeight * 0.5 && b.top > innerHeight * 0.5;
        state.fixed.set(el, atBottom);
      }
    }
    for (const [el, atBottom] of state.fixed) {
      if (atBottom ? showBottom : showTop) {
        revert(el, 'opacity');
      } else {
        override(el, 'transition', 'none');
        override(el, 'opacity', '0');
      }
    }
  }

  async function loadLazyContent() {
    for (const img of document.querySelectorAll('img[loading="lazy"], iframe[loading="lazy"]')) {
      img.loading = 'eager';
    }
    const step = viewRect().height;
    for (let i = 1; i < MAX_SCREENS; i++) {
      touch();
      const before = scrollPos().y;
      scrollToPos(0, i * step);
      await sleep(120);
      if (scrollPos().y <= before) break;
    }
    scrollToPos(0, 0);
    const pending = [...document.images]
      .filter((img) => !img.complete)
      .map((img) => new Promise((r) => { img.onload = img.onerror = r; }));
    await Promise.race([Promise.all([...pending, document.fonts.ready]), sleep(3000)]);
    await sleep(200);
  }

  function pageBackground() {
    for (const el of [state.scroller, document.body, document.documentElement]) {
      if (!el) continue;
      const color = getComputedStyle(el).backgroundColor;
      if (color && color !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(color)) return color;
    }
    return '#ffffff';
  }

  function touch() {
    clearTimeout(state.watchdog);
    state.watchdog = setTimeout(restore, WATCHDOG_MS);
  }

  async function prepare() {
    if (state) restore();
    state = { overrides: new Map(), fixed: new Map(), windowPos: [scrollX, scrollY] };

    const style = document.createElement('style');
    style.textContent = `
      *, *::before, *::after { scroll-behavior: auto !important; scroll-snap-type: none !important; scrollbar-width: none !important; }
      ::-webkit-scrollbar { display: none !important; }`;
    document.documentElement.appendChild(style);
    state.style = style;
    touch();

    state.scroller = findScroller();
    if (state.scroller) {
      state.scrollerPos = [state.scroller.scrollLeft, state.scroller.scrollTop];
    }
    await loadLazyContent();
    handleOverlays(true, true);

    const rect = viewRect();
    scrollToPos(1e7, 1e7);
    const max = scrollPos();
    scrollToPos(0, 0);
    touch();

    // 系统缩放下 clientHeight / scrollY 会取整，差 1～2px 时以 scrollHeight 为准
    const root = state.scroller ?? document.scrollingElement ?? document.documentElement;
    const exact = (sum, scrollSize) => (Math.abs(scrollSize - sum) <= 2 ? scrollSize : sum);
    const fullHeight = exact(max.y + rect.height, root.scrollHeight);
    const contentHeight = Math.min(fullHeight, rect.height * MAX_SCREENS);
    return {
      viewportWidth: innerWidth,
      viewportHeight: innerHeight,
      scale: devicePixelRatio, // 系统缩放 × 页面缩放
      rect,
      inner: !!state.scroller,
      contentWidth: state.scroller ? rect.width : exact(max.x + rect.width, root.scrollWidth),
      contentHeight,
      truncated: contentHeight < fullHeight,
      background: pageBackground(),
      title: document.title,
      url: location.href,
    };
  }

  async function goto(x, y, showTop, showBottom) {
    if (!state) throw new Error('page-restored');
    touch();
    scrollToPos(x, y);
    await nextPaint();
    handleOverlays(showTop, showBottom);
    await nextPaint();
    return scrollPos();
  }

  function restore() {
    if (!state) return;
    clearTimeout(state.watchdog);
    for (const [el, props] of state.overrides) {
      for (const prop of [...props.keys()]) revert(el, prop);
    }
    if (state.scroller) jump(state.scroller, ...state.scrollerPos);
    jump(window, ...state.windowPos);
    state.style.remove();
    state = null;
  }

  window.__fullPageShot = { prepare, goto, restore };
})();
