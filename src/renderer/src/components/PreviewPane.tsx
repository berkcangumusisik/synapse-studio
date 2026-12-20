import { useEffect, useRef, useState } from 'react';
import type { PreviewSpec } from '@shared/preview';
import { DEVICES } from '@shared/preview';

/**
 * Reserves space in the layout and reports it to the main process, which places a sandboxed native
 * view there. The page inside is never part of this renderer.
 */
export function PreviewPane({ id, spec, reloadToken, label }: { id: string; spec: PreviewSpec; reloadToken: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const lastSpec = useRef<PreviewSpec | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const api = window.synapse.preview;
    const send = () => {
      const r = box.current?.getBoundingClientRect();
      if (r) setSize((prev) => (prev && prev.width === r.width && prev.height === r.height ? prev : { width: r.width, height: r.height }));
      // Native views cannot be clipped, so a pane scrolled partly out of its area is hidden until it is back in view.
      const area = box.current?.parentElement?.closest('.proto-grid, .pv__stage, .export__preview, .center__content')?.getBoundingClientRect();
      const inside = !area || !r || (r.top >= area.top - 1 && r.bottom <= area.bottom + 1 && r.left >= area.left - 1 && r.right <= area.right + 1);
      void api.box(id, r && inside && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null);
    };
    void api.open(id, spec).then(() => {
      opened.current = true;
      lastSpec.current = spec;
      send();
    });
    const observer = new ResizeObserver(send);
    if (box.current) observer.observe(box.current);
    window.addEventListener('resize', send);
    const scroller = box.current?.parentElement?.closest('.proto-grid, .pv__stage, .center__content');
    scroller?.addEventListener('scroll', send, { passive: true });
    const timer = setInterval(send, 1000); // panel drags move the box without resizing it
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', send);
      scroller?.removeEventListener('scroll', send);
      clearInterval(timer);
      opened.current = false;
      void api.close(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const specKey = JSON.stringify(spec);
  useEffect(() => {
    if (!opened.current || !lastSpec.current || JSON.stringify(lastSpec.current) === specKey) return;
    const localeChanged = lastSpec.current.locale !== spec.locale;
    lastSpec.current = spec;
    void window.synapse.preview.update(id, spec, localeChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, specKey]);

  useEffect(() => {
    if (reloadToken > 0 && opened.current) void window.synapse.preview.update(id, spec, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadToken]);

  // The device bezel is drawn around the same rectangle the main process gives the native view.
  const device = DEVICES.find((d) => d.id === spec.device);
  let bezel: { width: number; height: number } | null = null;
  if (device && size) {
    const w = spec.landscape ? device.height : device.width;
    const h = spec.landscape ? device.width : device.height;
    const scale = Math.min(1, size.width / w, size.height / h);
    bezel = { width: Math.round(w * scale), height: Math.round(h * scale) };
  }
  return (
    <div ref={box} className="preview-pane" role="img" aria-label={label} data-preview-id={id}>
      {bezel && <div className={`preview-pane__device ${device?.id === 'desktop' ? 'preview-pane__device--desktop' : ''}`} style={bezel} aria-hidden="true" />}
    </div>
  );
}
