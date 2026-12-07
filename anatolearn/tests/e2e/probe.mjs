// Counts what a page leaves running: live WebGL contexts, event listeners on window/document, pending animation frames and
// observed elements. Install with page.addInitScript(installProbe) before the app loads; read with page.evaluate(() => window.__probe()).
export function installProbe() {
  const contexts = new Set();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function patched(type, ...rest) {
    const context = getContext.call(this, type, ...rest);
    if (context && /webgl/i.test(String(type))) contexts.add(context);
    return context;
  };
  // Listeners: the browser ignores a repeat of the same (type, listener, capture), so track it the same way.
  const registry = new WeakMap(); let listeners = 0;
  const captureOf = (options) => (typeof options === 'boolean' ? options : Boolean(options && options.capture));
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
    target.addEventListener = (type, listener, options) => {
      if (listener && !(options && typeof options === 'object' && (options.once || options.signal))) {
        const list = registry.get(target) || []; registry.set(target, list);
        if (!list.some((e) => e.type === type && e.listener === listener && e.capture === captureOf(options))) { list.push({ type, listener, capture: captureOf(options) }); listeners += 1; }
      }
      return add(type, listener, options);
    };
    target.removeEventListener = (type, listener, options) => {
      const list = registry.get(target) || [];
      const at = list.findIndex((e) => e.type === type && e.listener === listener && e.capture === captureOf(options));
      if (at >= 0) { list.splice(at, 1); listeners -= 1; }
      return remove(type, listener, options);
    };
  }
  const frames = new Set(); const raf = window.requestAnimationFrame.bind(window), caf = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = (callback) => { const id = raf((time) => { frames.delete(id); callback(time); }); frames.add(id); return id; };
  window.cancelAnimationFrame = (id) => { frames.delete(id); caf(id); };
  let observed = 0; const OriginalObserver = window.ResizeObserver;
  window.ResizeObserver = class extends OriginalObserver {
    constructor(callback) { super(callback); this.__targets = new Set(); }
    observe(target, options) { if (!this.__targets.has(target)) { this.__targets.add(target); observed += 1; } return super.observe(target, options); }
    unobserve(target) { if (this.__targets.delete(target)) observed -= 1; return super.unobserve(target); }
    disconnect() { observed -= this.__targets.size; this.__targets.clear(); return super.disconnect(); }
  };
  window.__probe = () => ({
    contexts: [...contexts].filter((context) => !context.isContextLost()).length,
    canvases: document.querySelectorAll('canvas').length,
    listeners, frames: frames.size, observed,
  });
}
