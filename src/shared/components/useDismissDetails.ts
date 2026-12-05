import { useEffect, useRef } from "react";

export function useDismissDetails() {
  const panel = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const closeOnOutsideClick = (event: MouseEvent) => {
      const details = panel.current;
      if (details?.open && !event.composedPath().includes(details)) details.open = false;
    };
    document.addEventListener("click", closeOnOutsideClick, true);
    return () => document.removeEventListener("click", closeOnOutsideClick, true);
  }, []);

  return panel;
}
