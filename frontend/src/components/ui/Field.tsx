import { WarningCircle } from "@phosphor-icons/react/dist/ssr";
import { cloneElement, forwardRef, isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { cn } from "@/lib/cn";

const control =
  "w-full rounded-sm border border-rule bg-raised px-3 text-body text-ink placeholder:text-ink-3 " +
  "transition-colors duration-(--duration-fast) ease-(--ease-out) hover:border-rule-strong " +
  "focus:border-clay focus:outline-none focus-visible:outline-none focus:ring-1 focus:ring-clay " +
  "aria-invalid:border-oxblood disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, ComponentProps<"input">>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(control, "h-9", className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, ComponentProps<"select">>(function Select(
  { className, children, ...rest },
  ref,
) {
  return (
    <select ref={ref} className={cn(control, "h-9 appearance-none pr-8 bg-no-repeat select-chevron", className)} {...rest}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, ComponentProps<"textarea">>(function Textarea(
  { className, ...rest },
  ref,
) {
  return <textarea ref={ref} className={cn(control, "min-h-20 py-2", className)} {...rest} />;
});

/** Label above, control, hint or error below (design skill §6). */
export function Field({
  label,
  htmlFor,
  error,
  hint,
  className,
  children,
  optional,
}: {
  label: string;
  htmlFor: string;
  error?: string | undefined;
  hint?: ReactNode;
  className?: string;
  optional?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-caption font-medium text-ink-2">
        {label}
        {optional && <span className="font-normal text-ink-3"> · optional</span>}
      </label>
      {error && isValidElement(children)
        ? cloneElement(children as ReactElement<Record<string, unknown>>, {
            "aria-invalid": true,
            "aria-describedby": `${htmlFor}-error`,
          })
        : children}
      {error ? (
        <p id={`${htmlFor}-error`} className="flex items-center gap-1 text-caption text-oxblood" role="alert">
          <WarningCircle size={14} aria-hidden /> {error}
        </p>
      ) : hint ? (
        <p className="text-caption text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}
