/**
 * The CDE Academy mark: an open book whose pages part around a drop.
 * The drop is cut out with a mask, so whatever is behind the mark shows through it.
 * Keep in step with app/icon.svg and public/brand/*.
 */
export const BOOK_LEFT = "M27 14C19.5 8.2 10 8 3 10v32c7-1.8 16.5-1.4 24 4z";
export const BOOK_RIGHT = "M29 14c7.5-5.8 17-6 24-4v32c-7-1.8-16.5-1.4-24 4z";
export const BOOK_DROP = "M28 16.5s-7.5 8.6-7.5 13.4a7.5 7.5 0 0 0 15 0C35.5 25.1 28 16.5 28 16.5z";

export function BrandMark({
  onDark = false,
  className,
}: {
  onDark?: boolean;
  className?: string;
}) {
  const id = onDark ? "cde-mark-cut-dark" : "cde-mark-cut";
  return (
    <svg viewBox="0 0 56 52" aria-hidden="true" focusable="false" className={className}>
      <mask id={id}>
        <rect width="56" height="52" fill="#fff" />
        <path d={BOOK_DROP} fill="#000" />
      </mask>
      <g mask={`url(#${id})`}>
        <path d={BOOK_LEFT} fill={onDark ? "#ffffff" : "var(--color-navy)"} />
        <path d={BOOK_RIGHT} fill="var(--color-bright)" />
      </g>
    </svg>
  );
}
