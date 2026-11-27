const INTERACTIVE_SELECTOR =
  'input, textarea, select, option, button, a, label, [role="button"], [contenteditable="true"], [data-no-drag-scroll]';

function findScrollableY(start: HTMLElement | null): HTMLElement | null {
  let el: HTMLElement | null = start;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 2) {
      return el;
    }
    el = el.parentElement;
  }
  return null;
}

export function installDragToScroll(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }

  let active = false;
  let moved = false;
  let suppressNextClick = false;
  let startX = 0;
  let startY = 0;
  let initialScrollLeft = 0;
  let initialScrollTop = 0;
  let horizontalTarget: HTMLElement | null = null;
  let verticalTarget: HTMLElement | null = null;

  const onPointerDown = (e: PointerEvent) => {
    // Let real touch screens use native 60fps momentum scrolling
    if (e.pointerType === 'touch' || e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;

    const hContainer = target.closest<HTMLElement>('[data-drag-scroll="x"]');
    if (hContainer && hContainer.scrollWidth > hContainer.clientWidth + 2) {
      active = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      initialScrollLeft = hContainer.scrollLeft;
      horizontalTarget = hContainer;
      verticalTarget = null;
      return;
    }

    if (target.closest(INTERACTIVE_SELECTOR)) return;

    active = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    horizontalTarget = null;
    verticalTarget = findScrollableY(target);
    initialScrollTop = verticalTarget ? verticalTarget.scrollTop : window.scrollY;
  };

  const onPointerMove = (e: PointerEvent) => {
    if (!active) return;

    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!moved) {
      const dist = horizontalTarget ? Math.abs(dx) : Math.hypot(dx, dy);
      if (dist < 6) return;
      moved = true;
      document.documentElement.classList.add('is-drag-scrolling');
    }

    if (horizontalTarget) {
      horizontalTarget.scrollLeft = initialScrollLeft - dx;
    } else if (verticalTarget) {
      verticalTarget.scrollTop = initialScrollTop - dy;
    } else {
      window.scrollTo({
        top: Math.max(0, initialScrollTop - dy),
        behavior: 'instant' as ScrollBehavior,
      });
    }
  };

  const finishDrag = () => {
    if (!active) return;
    if (moved) {
      suppressNextClick = true;
      window.setTimeout(() => {
        suppressNextClick = false;
      }, 60);
    }
    active = false;
    moved = false;
    horizontalTarget = null;
    verticalTarget = null;
    document.documentElement.classList.remove('is-drag-scrolling');
  };

  const onClickCapture = (e: MouseEvent) => {
    if (suppressNextClick) {
      e.preventDefault();
      e.stopPropagation();
      suppressNextClick = false;
    }
  };

  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerup', finishDrag, { passive: true });
  window.addEventListener('pointercancel', finishDrag, { passive: true });
  document.addEventListener('click', onClickCapture, true);

  return () => {
    document.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', finishDrag);
    window.removeEventListener('pointercancel', finishDrag);
    document.removeEventListener('click', onClickCapture, true);
    document.documentElement.classList.remove('is-drag-scrolling');
  };
}
