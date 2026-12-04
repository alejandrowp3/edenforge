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
  "relative inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap text-button font-sans font-semibold select-none " +
  "transition-[background-color,border-color,transform,color] duration-fast ease-out active:scale-[0.98] " +
  "disabled:opacity-45 disabled:active:scale-100 lg:min-h-10";
const variants: Record<Exclude<Variant, "primary">, string> = {
  secondary:
    "rounded-md border-[1.5px] border-border-control bg-secondary-action px-4 text-text hover:bg-secondary",
  tertiary: "rounded-md px-3 text-gold-ink hover:bg-secondary",
  destructive:
    "rounded-md border-[1.5px] border-error bg-error px-4 text-on-error hover:brightness-95",
};

/** Class names for links that should look like buttons. Primary uses <Button> for its bevelled frame. */
export function buttonClass(
  variant: Exclude<Variant, "primary">,
  className?: string,
) {
  return cn(base, variants[variant], className);
}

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
    // Two nested clipped layers give the gold hairline a bevelled outline. The focus ring stays on the button.
    return (
      <button
        ref={ref}
        type={type}
        disabled={disabled || loading}
        aria-busy={loading || undefined}
        className={cn(
          base,
          "group font-serif text-button-primary tracking-[0.01em] hover:brightness-110",
          className,
        )}
        {...rest}
      >
        <span
          aria-hidden="true"
          className="clip-bevel absolute inset-0 bg-border-deco"
        />
        <span
          aria-hidden="true"
          className="clip-bevel absolute inset-px bg-linear-to-b from-primary-top to-primary-bottom group-hover:from-primary-hover-top"
        />
        <span className="relative inline-flex items-center gap-2 px-5 text-on-primary">
          {content}
        </span>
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
        "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-text-2 transition-colors duration-fast hover:bg-secondary hover:text-text active:scale-95 disabled:opacity-45",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});
