"use client";

import type { ReactNode } from "react";

export function JumpLink({
  target,
  className,
  current,
  children,
}: {
  target: string;
  className?: string;
  current?: boolean;
  children: ReactNode;
}) {
  return (
    <a
      href={"#" + target}
      className={className}
      aria-current={current ? "page" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        const destination = document.getElementById(target);
        if (!destination) return;
        event.preventDefault();
        if (destination instanceof HTMLDetailsElement) destination.open = true;
        destination.focus({ preventScroll: true });
        destination.scrollIntoView();
      }}
    >
      {children}
    </a>
  );
}
