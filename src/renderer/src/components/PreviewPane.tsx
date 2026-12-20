import { useEffect, useRef } from 'react';
import type { PreviewSpec } from '@shared/preview';

/**
 * Reserves space in the layout and reports it to the main process, which places a sandboxed native
 * view there. The page inside is never part of this renderer.
 */
export function PreviewPane({ id, spec, reloadToken, label }: { id: string; spec: PreviewSpec; reloadToken: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const lastSpec = useRef<PreviewSpec | null>(null);

  useEffect(() => {
    const api = window.synapse.preview;
    const send = () => {
      const r = box.current?.getBoundingClientRect();
      void api.box(id, r && r.width > 0 && r.height > 0 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null);
    };
    void api.open(id, spec).then(() => {
      opened.current = true;
      lastSpec.current = spec;
      send();
    });
    const observer = new ResizeObserver(send);
    if (box.current) observer.observe(box.current);
    window.addEventListener('resize', send);
    const timer = setInterval(send, 1000); // panel drags move the box without resizing it
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', send);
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

  return <div ref={box} className="preview-pane" role="img" aria-label={label} data-preview-id={id} />;
}
