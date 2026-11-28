import { useEffect } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";

export interface LightboxItem {
  kind: "image" | "video";
  src: string;
}

/** Fullscreen media viewer. Arrow keys move, Escape closes. */
export function Lightbox({ items, index, onIndex, onClose }: { items: LightboxItem[]; index: number; onIndex: (i: number) => void; onClose: () => void }) {
  const item = items[index];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight") onIndex((index + 1) % items.length);
      if (e.key === "ArrowLeft") onIndex((index - 1 + items.length) % items.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, items.length, onClose, onIndex]);

  if (!item) return null;
  return createPortal(
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-black/90" onClick={onClose}>
      <button type="button" aria-label="Close" onClick={onClose} className="absolute end-4 top-4 grid size-10 place-items-center rounded-full bg-surface-3 hover:bg-accent hover:text-accent-ink">
        <X className="size-5" aria-hidden />
      </button>
      <div className="max-h-[90vh] w-[min(90vw,1600px)]" onClick={(e) => e.stopPropagation()}>
        {item.kind === "image" ? (
          <img src={item.src} alt="" className="mx-auto max-h-[90vh] rounded-md object-contain" />
        ) : (
          <div className="aspect-video w-full">
            <iframe src={item.src} title="Trailer" className="size-full rounded-md" allow="autoplay; encrypted-media; fullscreen" allowFullScreen />
          </div>
        )}
      </div>
      {items.length > 1 && (
        <>
          <button type="button" aria-label="Previous" onClick={(e) => { e.stopPropagation(); onIndex((index - 1 + items.length) % items.length); }} className="absolute start-4 top-1/2 grid size-12 -translate-y-1/2 place-items-center rounded-full bg-surface-3 hover:bg-accent hover:text-accent-ink">
            <ChevronLeft className="size-6 rtl:rotate-180" aria-hidden />
          </button>
          <button type="button" aria-label="Next" onClick={(e) => { e.stopPropagation(); onIndex((index + 1) % items.length); }} className="absolute end-4 top-1/2 grid size-12 -translate-y-1/2 place-items-center rounded-full bg-surface-3 hover:bg-accent hover:text-accent-ink">
            <ChevronRight className="size-6 rtl:rotate-180" aria-hidden />
          </button>
        </>
      )}
      <div className="absolute bottom-4 text-sm text-muted">{index + 1} / {items.length}</div>
    </div>,
    document.body,
  );
}
