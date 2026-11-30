"use client";

import { useEffect, useRef, useState } from "react";

// Mouse scrolling for the desk calendars (Homer, 30 Nov 2026). Moves the dates shown, a day at a time:
//  - click and drag the calendar left or right (like a map). A plain click on a booking still opens it;
//  - the mouse wheel over the row of dates at the top;
//  - Shift + mouse wheel, or a sideways trackpad swipe, anywhere on the calendar.
// The ordinary wheel elsewhere on the calendar still scrolls the page up and down. On a narrow screen where
// the calendar itself scrolls sideways, sideways scrolling is left to the browser; touch is never taken over.
//
// onShift(days) moves the calendar: negative is earlier, positive is later. labelWidth is the vehicle/model
// name column on the left (pixels) and days the number of day columns, so one day's width can be worked out.
export function useCalendarScroll(onShift: (days: number) => void, days: number, labelWidth = 200) {
  // A callback ref, so the scrolling is attached again whenever the calendar is shown (it can be hidden).
  const [grid, gridRef] = useState<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement>(null);
  const shift = useRef(onShift);
  shift.current = onShift;

  useEffect(() => {
    if (!grid) return;
    const dayWidth = () => Math.max(12, (grid.clientWidth - labelWidth) / days);
    const scroller = grid.parentElement;
    const scrollsSideways = () => Boolean(scroller && scroller.scrollWidth > scroller.clientWidth + 1);

    // Mouse wheel and trackpad
    let wheelLeft = 0;
    function onWheel(event: WheelEvent) {
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? grid!.clientWidth : 1;
      const dx = event.deltaX * scale;
      const dy = event.deltaY * scale;
      let delta = 0;
      if (Math.abs(dx) > Math.abs(dy) || (event.shiftKey && dy)) {
        if (scrollsSideways()) return;
        delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      } else if (headerRef.current && headerRef.current.contains(event.target as Node)) {
        delta = dy;
      } else {
        return;
      }
      event.preventDefault();
      wheelLeft += delta;
      const step = dayWidth();
      const moved = Math.trunc(wheelLeft / step);
      if (moved !== 0) {
        wheelLeft -= moved * step;
        shift.current(moved);
      }
    }

    // Click and drag
    let startX = 0;
    let applied = 0;
    let dragging = false;
    let pointerId: number | null = null;
    function onDown(event: PointerEvent) {
      if (event.pointerType !== "mouse" || event.button !== 0) return;
      if ((event.target as HTMLElement).closest("input, select, textarea, a")) return;
      pointerId = event.pointerId;
      startX = event.clientX;
      applied = 0;
      dragging = false;
    }
    function onMove(event: PointerEvent) {
      if (pointerId !== event.pointerId) return;
      const dx = event.clientX - startX;
      if (!dragging && Math.abs(dx) > 6) {
        dragging = true;
        grid!.setPointerCapture(event.pointerId);
        grid!.style.cursor = "grabbing";
        grid!.style.userSelect = "none";
      }
      if (!dragging) return;
      const days = Math.trunc(-dx / dayWidth());
      if (days !== applied) {
        shift.current(days - applied);
        applied = days;
      }
    }
    function onUp(event: PointerEvent) {
      if (pointerId !== event.pointerId) return;
      pointerId = null;
      if (!dragging) return;
      dragging = false;
      grid!.style.cursor = "";
      grid!.style.userSelect = "";
      if (grid!.hasPointerCapture(event.pointerId)) grid!.releasePointerCapture(event.pointerId);
      // A drag isn't a click: don't open the booking the mouse was let go over.
      const swallow = (click: Event) => {
        click.stopPropagation();
        click.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
    }

    grid.addEventListener("wheel", onWheel, { passive: false });
    grid.addEventListener("pointerdown", onDown);
    grid.addEventListener("pointermove", onMove);
    grid.addEventListener("pointerup", onUp);
    grid.addEventListener("pointercancel", onUp);
    return () => {
      grid.removeEventListener("wheel", onWheel);
      grid.removeEventListener("pointerdown", onDown);
      grid.removeEventListener("pointermove", onMove);
      grid.removeEventListener("pointerup", onUp);
      grid.removeEventListener("pointercancel", onUp);
    };
  }, [grid, days, labelWidth]);

  return { gridRef, headerRef };
}
