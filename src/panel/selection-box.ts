export type DragMode = 'replace' | 'add' | 'toggle';

const threshold = 5;

const edge = 28;

export function bindSelectionBox(
  viewport: HTMLElement,
  preview: (box: DOMRect, mode: DragMode) => void,
  finish: (commit: boolean) => void,
) {

  const box = document.createElement('div');

  box.className = 'selection-box';

  let cancel: (() => void) | undefined;

  viewport.addEventListener('pointerdown', (down) => {

    if (
      down.pointerType !== 'mouse' ||
      down.button !== 0 ||
      !(down.target instanceof Element) ||
      down.target.closest('label, #message, .gallery-controls, .download-controls, .open-photo') ||
      !viewport.querySelector('.tile')
    ) {
      return;
    }

    const bounds = viewport.getBoundingClientRect();

    const downX = down.clientX - bounds.left;

    const downY = down.clientY - bounds.top;

    if (downX >= viewport.clientWidth || downY >= viewport.clientHeight) {
      return;
    }

    const startX = downX + viewport.scrollLeft;

    const startY = downY + viewport.scrollTop;

    cancel?.();

    const mode = down.ctrlKey || down.metaKey ? 'toggle' : down.shiftKey ? 'add' : 'replace';

    const listeners = new AbortController();

    const { signal } = listeners;

    let point = down;
    let frame = 0;

    // Keep normal button clicks until the mouse moves far enough to start a box.
    const target = down.target.closest('.tile') ?? viewport;

    target.setPointerCapture(down.pointerId);

    function draw(scroll: boolean) {

      frame = 0;

      const current = viewport.getBoundingClientRect();

      const x = Math.max(0, Math.min(viewport.clientWidth, point.clientX - current.left));

      const y = Math.max(0, Math.min(viewport.clientHeight, point.clientY - current.top));

      if (scroll) {
        const speed = Math.min(0, y - edge) + Math.max(0, y + edge - viewport.clientHeight);

        viewport.scrollTop += speed;
      }

      const endX = x + viewport.scrollLeft;

      const endY = y + viewport.scrollTop;

      const rect = new DOMRect(
        Math.min(startX, endX),
        Math.min(startY, endY),
        Math.max(1, Math.abs(endX - startX)),
        Math.max(1, Math.abs(endY - startY)),
      );

      preview(rect, mode);

      box.style.left = rect.left + 'px';
      box.style.top = rect.top + 'px';
      box.style.width = rect.width + 'px';
      box.style.height = rect.height + 'px';
    }

    function schedule() {

      if (box.isConnected && !frame) {
        frame = requestAnimationFrame(() => draw(true));
      }
    }

    function end(commit: boolean) {

      listeners.abort();

      cancelAnimationFrame(frame);

      cancel = undefined;

      if (box.isConnected) {
        if (commit) {
          draw(false);
        }

        box.remove();
        finish(commit);
      }
    }

    cancel = () => end(false);

    viewport.addEventListener(
      'pointermove',
      (event) => {

        if (event.pointerId !== down.pointerId) {
          return;
        }

        point = event;

        if (!box.isConnected) {
          if (Math.hypot(point.clientX - down.clientX, point.clientY - down.clientY) < threshold) {
            return;
          }

          // Release over the viewport so the drag cannot also click a thumbnail.
          viewport.setPointerCapture(down.pointerId);
          viewport.append(box);
        }

        schedule();
      },
      { signal },
    );

    viewport.addEventListener('scroll', schedule, { signal });
    viewport.addEventListener(
      'pointerup',
      (event) => {

        if (event.pointerId === down.pointerId) {
          point = event;
          end(true);
        }
      },
      { signal },
    );
    viewport.addEventListener(
      'lostpointercapture',
      (event) => {

        if (event.target === viewport && event.pointerId === down.pointerId) {
          end(false);
        }
      },
      { signal },
    );
    viewport.addEventListener('pointercancel', cancel, { signal });

    window.addEventListener('blur', cancel, { signal });
    window.addEventListener(
      'keydown',
      (event) => {

        if (event.key === 'Escape') {
          end(false);
        }
      },
      { signal },
    );
  });

  return () => cancel?.();
}
