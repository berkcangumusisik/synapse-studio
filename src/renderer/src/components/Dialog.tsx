import { useEffect, useId, useRef, type ReactNode } from 'react';
import { coverPreviews } from '../previews';

/** Native modal <dialog>: built-in focus containment, Escape to close and inert background. */
export function Dialog({
  open,
  onClose,
  labelledBy,
  className,
  children,
}: {
  open: boolean;
  onClose: () => void;
  labelledBy: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
    // Native preview views are drawn above the page; hide them while a dialog is open.
    coverPreviews(id, open);
    return () => coverPreviews(id, false);
  }, [open, id]);
  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      className={`dialog ${className ?? ''}`}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      {open && children}
    </dialog>
  );
}
