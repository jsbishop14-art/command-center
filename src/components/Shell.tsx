"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

// The frame. On a phone the menu and the tools at the top are behind one button (docs/mockup/HomePhone).
export default function Shell({ nav, children }: { nav: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  // A menu entry for the screen he is already on leaves the address as it is, so the press closes it too.
  const pressed = (e: React.MouseEvent) => {
    if (open && (e.target as Element).closest("#main-menu a")) setOpen(false);
  };
  return (
    <div className="app-shell" data-menu={open ? "open" : undefined} onClick={pressed}>
      <div className="phone-bar">
        <span className="brand">Command Center</span>
        <button ref={button} type="button" className="phone-menu" aria-label={open ? "Close the menu" : "Menu"} aria-expanded={open} aria-controls="main-menu" data-testid="phone-menu" onClick={() => setOpen(!open)}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d={open ? "M6 6l12 12M18 6L6 18" : "M4 7h16M4 12h16M4 17h16"} />
          </svg>
        </button>
      </div>
      {nav}
      <div className="shell-main">{children}</div>
    </div>
  );
}
