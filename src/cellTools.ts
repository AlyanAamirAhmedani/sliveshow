// The buttons that move or delete a cell while it is on a slide.
//
// JupyterLab's own cell toolbar is hidden on slides: it follows the active
// cell, so it would sit on the projector all the time. These appear on the
// cell under the pointer (or the finger), and go again when it rests.

export type CellAction = 'up' | 'down' | 'delete';

export interface ICellTools {
  /** Hide the buttons, e.g. because the slide changed. */
  hide(): void;
  /** Say that a cell was deleted and offer to bring it back. */
  showUndo(undo: () => void): void;
  dispose(): void;
}

interface IOptions {
  /** Show the buttons on hover; when false only the undo notice is used. */
  hover: boolean;
  /** Whether `node` still is a cell of the notebook. */
  isEditable: (node: Element) => boolean;
  onAction: (node: Element, action: CellAction) => void;
}

const SHOWN = 'sliveshow-shown';
/** How long the buttons stay once the pointer rests, in ms. */
const REST = 2500;
/** How long a deletion can be undone from the slide, in ms. */
const UNDO = 8000;

const ICONS: Record<CellAction, { label: string; path: string }> = {
  up: { label: 'Move this cell up', path: 'M8 3v10M4 7l4-4 4 4' },
  down: { label: 'Move this cell down', path: 'M8 13V3M4 9l4 4 4-4' },
  delete: {
    label: 'Delete this cell',
    path: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5'
  }
};

const icon = (path: string): string =>
  '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" ' +
  'stroke="currentColor" stroke-width="1.5" stroke-linecap="round" ' +
  `stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;

/** Add the cell buttons to a deck. `container` is its `.reveal` element. */
export const createCellTools = (
  container: HTMLElement,
  options: IOptions
): ICellTools => {
  let target: Element | null = null;
  let restTimer = 0;
  let toast: HTMLElement | null = null;
  let toastTimer = 0;

  const bar = document.createElement('div');
  bar.className = 'sliveshow-cell-tools';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Cell');

  const hide = (): void => {
    window.clearTimeout(restTimer);
    bar.classList.remove(SHOWN);
    target = null;
  };

  (Object.keys(ICONS) as CellAction[]).forEach(action => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = action;
    button.title = ICONS[action].label;
    button.setAttribute('aria-label', ICONS[action].label);
    button.innerHTML = icon(ICONS[action].path);
    // Leave the focus where it is: in the notebook or on the slides.
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', event => {
      event.stopPropagation();
      const cell = target;
      hide();
      if (cell && options.isEditable(cell)) {
        options.onAction(cell, action);
      }
    });
    bar.appendChild(button);
  });

  const show = (cell: Element): void => {
    const frame = container.getBoundingClientRect();
    const box = cell.getBoundingClientRect();
    target = cell;
    bar.classList.add(SHOWN);
    const top = Math.max(box.top - frame.top, 4);
    const right = Math.max(frame.right - box.right, 4);
    bar.style.top = `${top}px`;
    bar.style.right = `${right}px`;
    window.clearTimeout(restTimer);
    restTimer = window.setTimeout(hide, REST);
  };

  const onPointerMove = (event: PointerEvent): void => {
    const over = event.target as Element | null;
    if (!over || event.buttons !== 0) {
      return; // selecting text, drawing, dragging
    }
    if (bar.contains(over)) {
      window.clearTimeout(restTimer);
      restTimer = window.setTimeout(hide, REST);
      return;
    }
    const cell = over.closest('.slides section.present .jp-Cell');
    if (cell && options.isEditable(cell)) {
      show(cell);
    } else {
      hide();
    }
  };
  // A finger has no hover: a tap on a cell shows its buttons.
  const onPointerUp = (event: PointerEvent): void => {
    if (event.pointerType !== 'mouse') {
      const cell = (event.target as Element | null)?.closest(
        '.slides section.present .jp-Cell'
      );
      if (cell && options.isEditable(cell)) {
        show(cell);
      }
    }
  };

  if (options.hover) {
    container.appendChild(bar);
    container.addEventListener('pointermove', onPointerMove);
    container.addEventListener('pointerup', onPointerUp);
    container.addEventListener('pointerleave', hide);
    container.addEventListener('scroll', hide, true);
  }

  const dropToast = (): void => {
    window.clearTimeout(toastTimer);
    toast?.remove();
    toast = null;
  };

  return {
    hide,
    showUndo: undo => {
      dropToast();
      toast = document.createElement('div');
      toast.className = 'sliveshow-toast';
      toast.setAttribute('role', 'status');
      const text = document.createElement('span');
      text.textContent = 'Cell deleted';
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'Undo';
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', event => {
        event.stopPropagation();
        dropToast();
        undo();
      });
      toast.append(text, button);
      container.appendChild(toast);
      toastTimer = window.setTimeout(dropToast, UNDO);
    },
    dispose: () => {
      hide();
      dropToast();
      bar.remove();
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerup', onPointerUp);
      container.removeEventListener('pointerleave', hide);
      container.removeEventListener('scroll', hide, true);
    }
  };
};
