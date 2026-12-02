import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Horizontal scroll container for a data table.
 *
 * When the table is wider (or taller) than the wrapper, the wrapper becomes a
 * focusable, labelled region so keyboard users can scroll it with the arrow
 * keys (WCAG 2.1.1, axe `scrollable-region-focusable`). When nothing
 * overflows it stays a plain div, so it adds no extra tab stop.
 */
export function TableWrap({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setScrollable(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // The table can grow (rows added, details opened) without the wrapper resizing.
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={ref}
      className={className ? `${className} table-wrap` : 'table-wrap'}
      {...(scrollable ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
    >
      {children}
    </div>
  );
}
