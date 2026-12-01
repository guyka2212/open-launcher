import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";

export const inputClass =
  "w-full select-text rounded-md border border-line bg-bg px-3 py-2 text-sm text-text placeholder:text-faint focus:border-accent focus:outline-none disabled:opacity-50";

export function Field({
  label,
  hint,
  error,
  counter,
  children,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  counter?: [number, number];
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">{label}</label>
        {counter && (
          <span className={`text-xs ${counter[0] > counter[1] ? "text-negative" : "text-faint"}`}>
            {counter[0]}/{counter[1]}
          </span>
        )}
      </div>
      {children(id)}
      {error ? <p className="text-xs text-negative">{error}</p> : hint ? <p className="text-xs text-faint">{hint}</p> : null}
    </div>
  );
}

export const TextInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function TextInput(
  { className = "", ...rest },
  ref,
) {
  return <input ref={ref} className={`${inputClass} ${className}`} {...rest} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function TextArea(
  { className = "", ...rest },
  ref,
) {
  return <textarea ref={ref} className={`${inputClass} min-h-24 resize-y ${className}`} {...rest} />;
});

export function Select({ className = "", children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${inputClass} ${className}`} {...rest}>
      {children}
    </select>
  );
}

export function Card({ title, action, children }: { title?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-line bg-surface p-5">
      {(title || action) && (
        <div className="mb-4 flex items-center justify-between gap-3">
          {title && <h2 className="text-lg font-semibold">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** Turns an ApiError's field details into a readable message. */
export function errorText(e: unknown): string | null {
  if (!e) return null;
  const err = e as { message?: string; details?: unknown };
  if (Array.isArray(err.details)) {
    const parts = err.details.map((d) => (typeof d === "string" ? d : (d as { path?: string; message?: string }).path ? `${(d as { path: string }).path}: ${(d as { message: string }).message}` : (d as { message?: string }).message ?? ""));
    return [err.message, ...parts].filter(Boolean).join(" · ");
  }
  return err.message ?? "Something went wrong";
}
