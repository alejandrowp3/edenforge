"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "../../lib/cn";

type Variant = "primary" | "secondary" | "tertiary" | "destructive";
type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  loading?: boolean;
  icon?: ReactNode;
};

const base =
  "relative inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap font-sans text-[15px] font-medium tracking-[0.005em] select-none " +
  "transition-[background-color,border-color,transform,color,filter] duration-fast ease-standard active:translate-y-px " +
  "disabled:opacity-45 disabled:active:translate-y-0";
const variants: Record<Exclude<Variant, "primary">, string> = {
  secondary:
    "rounded-md border border-border-control bg-surface px-4 text-text hover:bg-secondary",
  tertiary: "rounded-md px-3 text-gold-ink hover:bg-secondary",
  destructive:
    "rounded-md border border-error bg-error px-4 text-on-error hover:brightness-95",
};

/** Class names for links that should look like buttons. */
export function buttonClass(
  variant: Exclude<Variant, "primary">,
  className?: string,
) {
  return cn(base, variants[variant], className);
}

/** The bevelled primary button frame: gold hairline layer under a navy gradient layer, both clipped. */
export function PrimaryFrame() {
  return (
    <>
      <span
        aria-hidden="true"
        className="clip-bevel absolute inset-0 -z-10 bg-border-deco"
      />
      <span
        aria-hidden="true"
        className="clip-bevel absolute inset-px -z-10 bg-linear-to-b from-primary-top to-primary-bottom"
      />
    </>
  );
}

export const primaryClass =
  "ef-primary relative isolate inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap px-4 font-sans text-[15px] font-semibold text-on-primary " +
  "transition-[filter,transform] duration-fast hover:brightness-110 active:translate-y-px disabled:opacity-45";

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  {
    variant = "secondary",
    loading,
    icon,
    className,
    children,
    disabled,
    type = "button",
    ...rest
  },
  ref,
) {
  const content = (
    <>
      {loading ? (
        <Loader2
          aria-hidden="true"
          size={16}
          className="animate-spin motion-reduce:animate-none"
        />
      ) : (
        icon
      )}
      {children}
    </>
  );
  if (variant === "primary") {
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(primaryClass, className)}
        {...rest}
      >
        <PrimaryFrame />
        {content}
      </button>
    );
  }
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(base, variants[variant], className)}
      {...rest}
    >
      {content}
    </button>
  );
});

export const IconButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    label: string;
    children: ReactNode;
  }
>(function IconButton(
  { label, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text-2 transition-colors duration-fast hover:bg-secondary active:scale-95 disabled:opacity-45",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
