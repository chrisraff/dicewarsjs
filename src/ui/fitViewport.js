/**
 * Some embedded phone browsers lay out the page at full screen height even
 * with their toolbar open. Keep the HUD inside both the window Pixi draws
 * into and the visible part of the page. Either can resize independently.
 */
export function fitViewport(root, view = window) {
  const viewport = view.visualViewport;
  const resize = () => {
    // Pinching magnifies a portion of the layout. Keep its controls and
    // hit targets in place instead of reflowing them under the fingers.
    const visible = viewport && viewport.height * (viewport.scale || 1);
    const height = Math.min(view.innerHeight, visible || view.innerHeight);
    // A hidden web view can briefly report zero during a rotation.
    if (height > 0) root.style.setProperty('--dw-visible-height', `${height}px`);
  };

  resize();
  view.addEventListener('resize', resize);
  viewport?.addEventListener('resize', resize);
  view.addEventListener('pageshow', resize);
  return () => {
    view.removeEventListener('resize', resize);
    viewport?.removeEventListener('resize', resize);
    view.removeEventListener('pageshow', resize);
    root.style.removeProperty('--dw-visible-height');
  };
}
