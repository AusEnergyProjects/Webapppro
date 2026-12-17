"use client";

import { useEffect, useRef, useState } from "react";

export function TLinkMenuTrigger() {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const nav = menuTrigger.current?.closest("nav");
    if (nav) nav.scrollTop = 0;
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !nav?.contains(event.target)) setMenuOpen(false);
    };
    const selectItem = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest("button:not(.tlink-menu-trigger)")) {
        setMenuOpen(false);
        menuTrigger.current?.focus({ preventScroll: true });
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuTrigger.current?.focus({ preventScroll: true });
      }
    };
    nav?.addEventListener("click", selectItem);
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      nav?.removeEventListener("click", selectItem);
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [menuOpen]);
  return <button ref={menuTrigger} className="tlink-menu-trigger" type="button"
    aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2">
      <path d={menuOpen ? "M5 5l14 14M19 5L5 19" : "M3 5h18M3 12h18M3 19h18"} />
    </svg>
    {menuOpen ? "Close menu" : "Menu"}
  </button>;
}

export function TLinkAccountTrigger() {
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = trigger.current;
    const actions = button?.nextElementSibling;
    if (!button || !actions || !expanded) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !actions?.contains(event.target) && !button?.contains(event.target)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setExpanded(false);
        button?.focus({ preventScroll: true });
      }
    }
    function selected(event: Event) {
      if (event.target instanceof Element && event.target.closest("button,a")) setExpanded(false);
    }
    actions.addEventListener("click", selected);
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      actions.removeEventListener("click", selected);
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);
  return <button ref={trigger} type="button" className="tlink-account-trigger" aria-expanded={expanded}
    onClick={() => setExpanded(value => !value)}>Account
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>
  </button>;
}
