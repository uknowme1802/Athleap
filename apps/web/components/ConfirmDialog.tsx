"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

export interface ConfirmOptions {
  title: string;
  /** More detail under the title. */
  message?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Styles the confirm button as a warning (cancelling, removing, suspending). */
  danger?: boolean;
}

type Ask = (options: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

/** Asks a yes/no question in a dialog that matches the site. Use as `if (await ask({ title: "..." })) ...`. */
export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext);
  if (!ask) throw new Error("useConfirm needs a ConfirmProvider above it");
  return ask;
}

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<{ options: ConfirmOptions; resolve: (ok: boolean) => void } | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const ask = useCallback<Ask>(
    (options) =>
      new Promise<boolean>((resolve) => {
        returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setOpen({ options, resolve });
      }),
    [],
  );

  const close = useCallback(
    (ok: boolean) => {
      open?.resolve(ok);
      setOpen(null);
      returnFocus.current?.focus();
    },
    [open],
  );

  // Escape cancels, Tab stays inside the dialog, and the page behind does not scroll.
  useEffect(() => {
    if (!open) return;
    confirmRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close(false);
      } else if (e.key === "Tab") {
        const buttons = document.querySelectorAll<HTMLElement>(".dialog button");
        if (buttons.length === 0) return;
        const first = buttons[0]!;
        const last = buttons[buttons.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [open, close]);

  const o = open?.options;
  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {o && (
        <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
          <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dialog-title" aria-describedby={o.message ? "dialog-message" : undefined}>
            <h3 id="dialog-title">{o.title}</h3>
            {o.message && <p id="dialog-message" className="muted">{o.message}</p>}
            <div className="dialog-actions">
              <button className="btn btn-ghost" onClick={() => close(false)}>{o.cancelLabel ?? "Cancel"}</button>
              <button ref={confirmRef} className={"btn " + (o.danger ? "btn-danger" : "btn-primary")} onClick={() => close(true)}>
                {o.confirmLabel ?? "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}
