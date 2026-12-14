'use client';

import { useEffect, useRef, useState } from 'react';

/** Smallest thumb height in px, so a very long page keeps a thumb that the mouse can catch. */
const MIN_THUMB = 32;
/** Time in ms that the thumb stays visible after the last scroll. */
const HIDE_DELAY = 1000;

/** The track starts below the sticky header. */
const trackTop = () =>
  parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--navbar-h')) || 0;

/**
 * The page scrollbar, drawn over the content.
 *
 * Browsers removed `overflow: overlay`, so a classic scrollbar takes room on the right only and the
 * page is off center. `globals.css` hides the native page scrollbar on a mouse device, and this bar
 * replaces it. It takes no room. The track starts below the site header. Wheel, keyboard and touch
 * scroll stay native. The bar only shows the position and accepts a drag.
 */
export default function PageScrollbar() {
  const thumbRef = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState(false);
  const dragRef = useRef<{ startY: number; startScroll: number } | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Shows the thumb now and hides it after `HIDE_DELAY`. */
  const reveal = () => {
    setVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setVisible(false), HIDE_DELAY);
  };

  useEffect(() => {
    const root = document.documentElement;
    const thumb = thumbRef.current;
    if (!thumb) return;
    let frame = 0;

    const layout = () => {
      frame = 0;
      const top = trackTop();
      const track = window.innerHeight - top;
      const range = root.scrollHeight - window.innerHeight;
      // A locked page (an open dialog) and a page that fits the window show no bar.
      if (range <= 0 || track <= 0 || getComputedStyle(root).overflowY === 'hidden') {
        thumb.style.display = 'none';
        return;
      }
      const height = Math.max(MIN_THUMB, (track * window.innerHeight) / root.scrollHeight);
      const offset = (window.scrollY / range) * (track - height);
      thumb.style.display = '';
      thumb.style.height = `${height}px`;
      thumb.style.transform = `translateY(${top + offset}px)`;
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(layout);
    };
    const onScroll = () => {
      schedule();
      reveal();
    };

    layout();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', schedule);
    // The page height changes without a scroll when content loads.
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    resize?.observe(document.body);
    // `lockScroll` and `useOverlayOpen` change the root element and fire no scroll event.
    const mutation = new MutationObserver(schedule);
    mutation.observe(root, {
      attributes: true,
      attributeFilter: ['style', 'class', 'data-overlay-open'],
    });

    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(hideTimer.current);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', schedule);
      resize?.disconnect();
      mutation.disconnect();
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startScroll: window.scrollY };
    setActive(true);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const thumb = thumbRef.current;
    if (!drag || !thumb) return;
    const root = document.documentElement;
    const top = trackTop();
    const free = window.innerHeight - top - thumb.offsetHeight;
    if (free <= 0) return;
    const range = root.scrollHeight - window.innerHeight;
    window.scrollTo({ top: drag.startScroll + ((e.clientY - drag.startY) / free) * range });
  };
  const endDrag = () => {
    dragRef.current = null;
    setActive(false);
    reveal();
  };

  const shown = visible || active;
  return (
    <div
      ref={thumbRef}
      aria-hidden="true"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerEnter={() => {
        clearTimeout(hideTimer.current);
        setVisible(true);
      }}
      onPointerLeave={() => {
        if (!dragRef.current) reveal();
      }}
      className={`page-scrollbar group fixed right-0 top-0 z-page-scrollbar w-3 touch-none select-none transition-opacity duration-300 hover:opacity-100 ${
        shown ? 'opacity-100' : 'opacity-0'
      }`}
    >
      <div
        className={`ml-auto h-full rounded-full transition-[width,background-color] ${
          active ? 'w-2 bg-black/50' : 'w-1.5 bg-black/30 group-hover:w-2 group-hover:bg-black/50'
        }`}
      />
    </div>
  );
}
