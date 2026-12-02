/** Small-surface lens optics. Maps are generated locally only when geometry changes.
 * A single displacement pass affects the backdrop, never the label or icon.
 * No external images, continuous render loop, or hardware bridge calls.
 */
const root = document.querySelector('.app, #root');
if (root) {
  const lensSelector = '.seg-thumb, .segment-thumb, .osd-pill';
  // Keep large reading surfaces static: moving their fill repaints the whole window.
  const lightSelector = '.segmented, .icon-btn, .back-btn, .icon-button, .nav-item.active';
  const blockers = ['(prefers-reduced-transparency: reduce)', '(prefers-contrast: more)', '(forced-colors: active)'].map(q => matchMedia(q));
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  const defs = document.createElementNS(NS, 'defs');
  svg.append(defs);
  document.body.append(svg);
  const cache = new Map();
  const observed = new Set();
  const resizeTimers = new Map();
  const surfaces = new Set();
  let serial = 0, frame = 0, pending = null, lastReflection = 0;
  const supported = CSS.supports('backdrop-filter', 'url(#glass-lens)');
  const disabled = () => blockers.some(q => q.matches);
  const el = (name, attrs) => {
    const node = document.createElementNS(NS, name);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
    return node;
  };
  function lensMap(width, height, radius) {
    // Signed distance to a rounded rectangle. The center is neutral; only the
    // inner 7px rim samples a displaced background, preserving readable content.
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const px = x + .5 - width / 2, py = y + .5 - height / 2;
      const qx = Math.abs(px) - (width / 2 - radius), qy = Math.abs(py) - (height / 2 - radius);
      const ax = Math.max(qx, 0), ay = Math.max(qy, 0), length = Math.hypot(ax, ay);
      const distance = length + Math.min(Math.max(qx, qy), 0) - radius;
      let nx = 0, ny = 0;
      if (length > 0) { nx = ax / length * Math.sign(px); ny = ay / length * Math.sign(py); }
      else if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py);
      const t = Math.max(0, Math.min(1, -distance / 7));
      const bend = distance <= 0 && distance >= -7 ? Math.sin(Math.PI * t) * .48 : 0;
      const i = (y * width + x) * 4;
      image.data[i] = Math.round((.5 - nx * bend) * 255);
      image.data[i + 1] = Math.round((.5 - ny * bend) * 255);
      image.data[i + 2] = 128; image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }
  function attach(surface) {
    if (!supported || disabled() || !surface.isConnected) {
      surface.removeAttribute('data-glass-lens'); return;
    }
    // offset dimensions ignore the segmented thumb's transition transform.
    const width = Math.round(surface.offsetWidth), height = Math.round(surface.offsetHeight);
    if (!width || !height || width > 600 || height > 128) { surface.removeAttribute('data-glass-lens'); return; }
    const radius = Math.min(parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 12, width / 2, height / 2);
    const key = `${width}/${height}/${radius}`;
    let id = cache.get(key);
    if (!id) {
      // A window has only a handful of selection geometries; bound cache growth.
      if (cache.size >= 32) {
        const active = new Set([...observed].filter(node => node.dataset.glassLens === 'ready')
          .map(node => node.style.getPropertyValue('--lens-filter')));
        const unused = [...cache].find(([, value]) => !active.has(`url(#${value})`));
        if (!unused) { surface.removeAttribute('data-glass-lens'); return; }
        cache.delete(unused[0]); document.getElementById(unused[1])?.remove();
      }
      const image = lensMap(width, height, radius);
      if (!image) return;
      id = `glass-lens-${++serial}`;
      const filter = el('filter', { id, x: -4, y: -4, width: width + 8, height: height + 8, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' });
      filter.append(
        el('feImage', { href: image, x: 0, y: 0, width, height, preserveAspectRatio: 'none', result: 'rim' }),
        el('feDisplacementMap', { in: 'SourceGraphic', in2: 'rim', scale: 7, xChannelSelector: 'R', yChannelSelector: 'G' }),
      );
      defs.append(filter); cache.set(key, id);
    }
    surface.style.setProperty('--lens-filter', `url(#${id})`);
    surface.dataset.glassLens = 'ready';
  }
  function clearResizeTimers() {
    for (const timer of resizeTimers.values()) clearTimeout(timer);
    resizeTimers.clear();
  }
  const resize = new ResizeObserver(entries => {
    for (const {target} of entries) {
      clearTimeout(resizeTimers.get(target));
      resizeTimers.delete(target);
      if (document.hidden || disabled()) continue;
      if (!target.style.getPropertyValue('--lens-filter')) attach(target);
      else {
        // The moving thumb can animate width. Use native glass while resizing,
        // then build one final map, never one canvas per animation frame.
        target.removeAttribute('data-glass-lens');
        resizeTimers.set(target, setTimeout(() => {
          resizeTimers.delete(target); if (!document.hidden) attach(target);
        }, 100));
      }
    }
  });
  function scan() {
    for (const node of observed) if (!node.isConnected) {
      resize.unobserve(node); observed.delete(node);
      clearTimeout(resizeTimers.get(node)); resizeTimers.delete(node);
    }
    for (const node of root.querySelectorAll(lensSelector)) if (!observed.has(node)) {
      observed.add(node); resize.observe(node);
    }
    for (const node of surfaces) if (!node.isConnected) surfaces.delete(node);
  }
  const observer = new MutationObserver(scan);
  observer.observe(root, {childList:true, subtree:true});
  scan();
  function reset() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0; pending = null; lastReflection = 0;
    for (const node of surfaces) {
      node.style.removeProperty('--glass-x'); node.style.removeProperty('--glass-y');
    }
    surfaces.clear();
  }
  function refresh() {
    reset(); clearResizeTimers();
    for (const node of observed) attach(node);
  }
  function move(event) {
    if (motion.matches || disabled() || document.hidden || !document.hasFocus()) return;
    const target = event.target instanceof Element ? event.target : null;
    const surface = target?.closest(lightSelector);
    if (!surface || !root.contains(surface)) {
      if (frame || surfaces.size) reset();
      return;
    }
    pending = { surface, x:event.clientX, y:event.clientY };
    if (frame) return;
    frame = requestAnimationFrame(timestamp => {
      frame = 0;
      if (!pending || document.hidden || motion.matches || disabled()) return;
      // Reflections need not repaint at a 144/240Hz pointer rate. No self-scheduled loop.
      if (timestamp - lastReflection < 1000 / 60) return;
      lastReflection = timestamp;
      const {surface, x, y} = pending; pending = null;
      for (const node of surfaces) if (node !== surface) {
        node.style.removeProperty('--glass-x'); node.style.removeProperty('--glass-y'); surfaces.delete(node);
      }
      for (const node of [surface]) {
        if (!node) continue;
        const rect = node.getBoundingClientRect();
        const lightX = `${Math.round(Math.max(0, Math.min(100, (x - rect.left) / rect.width * 100)))}%`;
        const lightY = `${Math.round(Math.max(0, Math.min(100, (y - rect.top) / rect.height * 100)))}%`;
        if (node.style.getPropertyValue('--glass-x') !== lightX) node.style.setProperty('--glass-x', lightX);
        if (node.style.getPropertyValue('--glass-y') !== lightY) node.style.setProperty('--glass-y', lightY);
        surfaces.add(node);
      }
    });
  }
  root.addEventListener('pointermove', move, {passive:true});
  root.addEventListener('pointerleave', reset);
  window.addEventListener('blur', reset);
  function visibility() {
    reset(); clearResizeTimers();
    if (!document.hidden) for (const node of observed) attach(node);
  }
  document.addEventListener('visibilitychange', visibility);
  blockers.forEach(q => q.addEventListener('change', refresh));
  motion.addEventListener('change', reset);
  window.addEventListener('pagehide', event => {
    reset(); clearResizeTimers();
    if (event.persisted) return;
    observer.disconnect(); resize.disconnect(); svg.remove();
    root.removeEventListener('pointermove', move); root.removeEventListener('pointerleave', reset);
    window.removeEventListener('blur', reset); document.removeEventListener('visibilitychange', visibility);
    blockers.forEach(q => q.removeEventListener('change', refresh)); motion.removeEventListener('change', reset);
  });
}
