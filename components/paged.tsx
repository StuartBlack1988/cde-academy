"use client";

import { Children, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/**
 * Shows a few items at a time with Previous and Next, so a long list never makes the page scroll.
 * It shows up to `pageSize` items, fewer when the card is too short to fit them.
 */
export function Paged({ children, pageSize, label, empty }: { children: ReactNode; pageSize: number; label: string; empty: ReactNode }) {
  const items = Children.toArray(children);
  const list = useRef<HTMLUListElement>(null);
  const [fit, setFit] = useState(pageSize);
  const [start, setStart] = useState(0);
  const [height, setHeight] = useState(0);
  const first = Math.min(start, Math.max(0, items.length - 1));
  const page = Math.floor(first / fit);
  const pages = Math.max(1, Math.ceil(items.length / fit));

  // When the card changes size, start again from the full page and shrink to what fits.
  useEffect(() => {
    const element = list.current;
    if (!element) return;
    let last = -1;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry.contentRect.height);
      if (next === last) return;
      last = next;
      setFit(pageSize);
      setHeight(next);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [pageSize]);

  // Opening a long comment doesn't re-run this, so the list scrolls inside instead of losing items.
  useLayoutEffect(() => {
    const element = list.current;
    if (element && fit > 1 && element.scrollHeight > element.clientHeight + 1) setFit(fit - 1);
  }, [fit, first, height, items.length]);

  if (items.length === 0) return <div className="text-sm text-ink/75">{empty}</div>;
  const shown = page * fit;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <ul ref={list} aria-label={label} className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto">
        {items.slice(shown, shown + fit)}
      </ul>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <button
            type="button"
            className="secondary px-3 py-1 text-sm"
            // aria-disabled rather than disabled, which would drop keyboard focus to the page on the first page.
            aria-disabled={page === 0}
            onClick={() => page > 0 && setStart(shown - fit)}
          >
            Previous<span className="sr-only"> {label}</span>
          </button>
          <span aria-live="polite" className="text-ink/75">
            {page + 1} of {pages}
          </span>
          <button
            type="button"
            className="secondary px-3 py-1 text-sm"
            // aria-disabled rather than disabled, which would drop keyboard focus to the page on the last page.
            aria-disabled={page >= pages - 1}
            onClick={() => page < pages - 1 && setStart(shown + fit)}
          >
            Next<span className="sr-only"> {label}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Two or more views in one card, as tabs: underlined, so they don't look like the pill links that
 * change page. Arrow keys, Home and End move between tabs (the WAI-ARIA tabs pattern).
 */
export function Switcher({ labels, children, title }: { labels: string[]; children: ReactNode; title: string }) {
  const panels = Children.toArray(children);
  const [index, setIndex] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const id = useId();

  function onKeyDown(event: React.KeyboardEvent) {
    const last = labels.length - 1;
    const next =
      event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0
      : event.key === "End" ? last
      : null;
    if (next === null) return;
    event.preventDefault();
    setIndex(next);
    tabs.current[next]?.focus();
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-line">
        <h3 id={`${id}-title`} className="pb-1.5 text-base font-semibold text-navy">
          {title}
        </h3>
        <div role="tablist" aria-labelledby={`${id}-title`} className="flex gap-3" onKeyDown={onKeyDown}>
          {labels.map((label, i) => (
            <button
              key={label}
              ref={(element) => {
                tabs.current[i] = element;
              }}
              type="button"
              role="tab"
              id={`${id}-tab-${i}`}
              aria-selected={i === index}
              aria-controls={`${id}-panel`}
              tabIndex={i === index ? 0 : -1}
              onClick={() => setIndex(i)}
              className={`-mb-px rounded-none border-0 border-b-2 bg-transparent px-1 pb-1.5 pt-0 text-sm shadow-none ${i === index ? "border-navy font-semibold text-navy" : "border-transparent font-medium text-ink/75 hover:text-navy"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${index}`} className="flex min-h-0 flex-1 flex-col">
        {panels[index]}
      </div>
    </div>
  );
}

/** A comment cut to a few lines, opened in full with a click. `label` names it for screen readers ("comment from 3 Dec 2026"). */
export function Clamped({ text, label }: { text: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 180;
  return (
    <span className="block">
      <span className={`whitespace-pre-line ${!open && long ? "line-clamp-3" : "block"}`}>{text}</span>
      {long ? (
        <button type="button" className="mt-0.5 border-0 bg-transparent p-0 text-sm font-semibold text-navy underline shadow-none" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Read all"}
          {label ? <span className="sr-only"> of the {label}</span> : null}
        </button>
      ) : null}
    </span>
  );
}
