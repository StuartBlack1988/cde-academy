"use client";

import { Children, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";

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

/** Two or more views in one card, chosen with a segmented control. */
export function Switcher({ labels, children, title }: { labels: string[]; children: ReactNode; title: string }) {
  const panels = Children.toArray(children);
  const [index, setIndex] = useState(0);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-navy">{title}</h3>
        <div role="group" aria-label={`${title}: choose`} className="inline-flex rounded-full border border-line p-0.5 text-sm">
          {labels.map((label, i) => (
            <button
              key={label}
              type="button"
              aria-pressed={i === index}
              onClick={() => setIndex(i)}
              className={`rounded-full px-3 py-1 text-sm ${i === index ? "bg-navy text-white" : "bg-transparent text-ink shadow-none hover:bg-mist"}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {panels[index]}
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
