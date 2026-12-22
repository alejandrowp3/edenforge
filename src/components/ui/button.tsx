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

// One family, after the game's buttons: a serif label on a bevelled, gold-rimmed face with a star behind it.
// The frame is drawn by .ef-btn in styles/buttons.css; variants change only the face and label colours.
const base =
  "relative isolate inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap px-5 font-serif text-[16px] tracking-[0.015em] select-none " +
  "transition-[transform,color,filter] duration-fast ease-standard active:translate-y-px " +
  "disabled:opacity-45 disabled:active:translate-y-0";
const variants: Record<Variant, string> = {
  primary:
    "ef-btn ef-primary text-cta-text [text-shadow:0_1px_2px_rgba(0,0,0,.65)] hover:brightness-115",
  secondary: "ef-btn ef-secondary text-text hover:brightness-110",
  tertiary: "rounded-sm text-gold-ink hover:bg-secondary",
  destructive: "ef-btn ef-destructive text-on-error hover:brightness-105",
};

/** Class names for links that should look like buttons. */
export function buttonClass(variant: Variant, className?: string) {
  return cn(base, variants[variant], className);
}

export const primaryClass = buttonClass("primary");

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
