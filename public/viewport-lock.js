/* Bloqueia o zoom da página sem bloquear a rolagem e os controles normais. */
(() => {
  // Public storefront is not a map screen and must allow browser zoom.
  if(location.pathname==='/'&&!window.__crjNativeApp)return;
  const cancelZoom = (event) => {
    if (event.cancelable) event.preventDefault();
  };
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, cancelZoom, { capture: true, passive: false });
  }
  document.addEventListener('touchmove', (event) => {
    if (event.touches.length > 1) cancelZoom(event);
  }, { capture: true, passive: false });
  document.addEventListener('wheel', (event) => {
    if (event.ctrlKey || event.metaKey) cancelZoom(event);
  }, { capture: true, passive: false });
  document.addEventListener('keydown', (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (['+', '=', '-', '_', 'Add', 'Subtract'].includes(event.key) ||
        ['NumpadAdd', 'NumpadSubtract'].includes(event.code)) cancelZoom(event);
    // Ctrl/Cmd+0 remains available to restore a browser zoom set outside the app.
  }, { capture: true });
})();
