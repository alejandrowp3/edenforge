"use client";

import { useEffect, useRef } from "react";
import { Button } from "../../components/ui/button";

/** End of the drawn list: asks for the next records before the reader reaches it, with a button as a fallback. */
export function MoreRecords({
  drawn,
  onNear,
}: {
  /** Records drawn so far. Observing again after each batch keeps filling while the end stays near. */
  drawn: number;
  onNear: () => void;
}) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = end.current;
    if (!element || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onNear();
      },
      {
        root: element.closest("[data-scroller]"),
        rootMargin: "0px 0px 1500px 0px",
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [drawn, onNear]);
  return (
    <div ref={end} className="flex justify-center py-4">
      <Button onClick={onNear}>Show more</Button>
    </div>
  );
}
