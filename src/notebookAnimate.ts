// In-notebook animation renderer.
//
// Makes the SAME markdown cells that animate in the Reveal.js slideshow
// (`<div data-animate>` blocks and `:::{svg-animate}` directives) animate in
// the normal notebook view as well — one source, works in both.
//
// Why this is needed: JupyterLab's markdown sanitizer strips `data-animate`
// attributes, inline `<svg>` and the JSON config comments, so the block
// renders empty (or as literal `:::` text) in the notebook, and nothing
// drives svg.js outside of Reveal. This plugin reads the RAW cell source via
// `sharedModel.getSource()` (the same sanitizer bypass the slideshow uses in
// plugin.ts), re-injects the animation block into the rendered cell, typesets
// any math inside it with the MathJax 4 SVG typesetter (so `mj[...]` /
// `\class` selectors work), and drives the animation with a standalone
// svg.js timeline (src/rajgoel/animateStandalone.js) — no Reveal required.

import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { ILatexTypesetter } from '@jupyterlab/rendermime';
import { PLUGIN_ID } from './constants';

export const ANIMATION_CLASS = 'sliveshow-notebook-animation';

// The rendered-markdown container differs by renderer: stock JupyterLab uses
// `.jp-RenderedMarkdown`, while jupyterlab-myst (used on DIVE) renders into a
// `.jp-RenderedHTMLCommon.not-prose` node without the markdown class. Both
// share jp-RenderedHTMLCommon; keep the specific class first for stock Lab.
export const RENDERED_SELECTOR = '.jp-RenderedMarkdown, .jp-RenderedHTMLCommon';

// Diagnostic logging. Silent by default; the integration bugs found on the
// DIVE hub (re-render wipes, renderer differences, stale bundles) were all
// diagnosed from these messages, so they stay available on demand. Turn them
// on from the browser console with:
//   window.SLIVESHOW_DEBUG = true    (then re-render the cell)
const log = (...args: any[]): void => {
  if ((window as any).SLIVESHOW_DEBUG) {
    console.log('sliveshow-nb:', ...args);
  }
};

/**
 * The animation block extracted from raw markdown source, plus which syntax
 * it came from — the two syntaxes leave completely different things behind in
 * the rendered output, so the injection site is found differently for each.
 */
export interface IExtractedAnimation {
  div: HTMLElement;
  kind: 'html' | 'directive';
  /** The block's text, by which to recognise what the renderer left of it. */
  text: string;
}

/** Fired on a cell's node when a slideshow has given the cell back. */
export const RELEASED_EVENT = 'sliveshow:released';

/** Text without white space: renderers re-flow it. */
const squash = (text: string | null): string =>
  (text ?? '').replace(/\s+/g, '');

/**
 * Extract the animation block from raw markdown source as a detached
 * `<div data-animate>` element. Mirrors the two branches of
 * `addToRevealSlide` in plugin.ts (raw HTML and {svg-animate} directive).
 */
export const extractAnimateDiv = (src: string): IExtractedAnimation | null => {
  if (src.includes('data-animate')) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = src;
    const animDiv = wrapper.querySelector('[data-animate]');
    if (animDiv) {
      return {
        div: animDiv as HTMLElement,
        kind: 'html',
        text: squash(animDiv.textContent)
      };
    }
  }
  if (src.includes(':::{svg-animate}')) {
    const directiveMatch = src.match(
      /:::\{svg-animate\}[^\n]*\n(?::[a-z-]+:[^\n]*\n)*([\s\S]*?):::/
    );
    if (directiveMatch) {
      const animDiv = document.createElement('div');
      animDiv.setAttribute('data-animate', '');
      animDiv.innerHTML = directiveMatch[1].trim();
      return {
        div: animDiv,
        kind: 'directive',
        text: squash(animDiv.textContent)
      };
    }
  }
  return null;
};

/** Climb from a matched node to the top-level block inside `rendered`. */
const topLevelBlock = (rendered: HTMLElement, el: Element): Element => {
  let node: Element = el;
  while (node.parentElement && node.parentElement !== rendered) {
    node = node.parentElement;
  }
  return node;
};

/**
 * Find what the renderer left behind of the animation block, so the animated
 * version can take its place. Which strategy applies is decided by the syntax
 * we extracted, not by guessing from the DOM:
 *
 * - `html`: JupyterLab's sanitizer strips `data-animate` and the inline SVG
 *   but keeps the wrapper `<div>` — now attribute-less.
 * - `directive`: with the stock renderer the `:::{svg-animate}` lines survive
 *   as literal text; with jupyterlab-myst (DIVE) myst parses `:::` itself and
 *   replaces the block with an "Unknown Directive" error component. Either
 *   way the rendered output is the only top-level block mentioning
 *   `svg-animate`, so match on that and replace the whole block.
 */
export const findSanitizedLeftover = (
  rendered: HTMLElement,
  kind: 'html' | 'directive'
): Element | null => {
  // (see also `findLeftoverText`, which recognises the block by its text)
  if (kind === 'html') {
    const divs = rendered.querySelectorAll('div');
    for (let i = 0; i < divs.length; i++) {
      if (divs[i].attributes.length === 0) {
        return divs[i];
      }
    }
    return null;
  }

  const paragraphs = rendered.querySelectorAll('p');
  for (let i = 0; i < paragraphs.length; i++) {
    if (
      (paragraphs[i].textContent || '').trim().startsWith(':::{svg-animate}')
    ) {
      return topLevelBlock(rendered, paragraphs[i]);
    }
  }
  // No literal `:::` text: jupyterlab-myst parsed the directive itself and
  // owns this output. Caller mounts outside its React tree instead.
  return null;
};

/**
 * Find what the renderer left of an animation block by its text.
 *
 * The sanitizer drops the `<svg>` tags and keeps the labels inside them, so
 * the leftover reads as one run-together line: "X1X2Y1.02502...". Unlike
 * `findSanitizedLeftover` this needs no particular structure and never takes
 * another block of the cell for the leftover, so it is safe to run again
 * whenever the cell has been drawn anew. `placed` is the live block, which is
 * of course not a leftover.
 */
export const findLeftoverText = (
  root: HTMLElement,
  text: string,
  placed: HTMLElement
): Element | null => {
  if (!text) {
    return null;
  }
  const divs = root.querySelectorAll('div');
  for (let i = 0; i < divs.length; i++) {
    const div = divs[i];
    if (
      div.attributes.length === 0 &&
      !div.contains(placed) &&
      !placed.contains(div) &&
      squash(div.textContent) === text
    ) {
      return div;
    }
  }
  return null;
};

const plugin: JupyterFrontEndPlugin<void> = {
  id: `${PLUGIN_ID}:notebook-animate`,
  description: 'Renders sliveshow SVG/MathJax animations in the notebook view.',
  autoStart: true,
  requires: [INotebookTracker],
  optional: [ILatexTypesetter],
  activate: (
    app: JupyterFrontEnd,
    tracker: INotebookTracker,
    typesetter: ILatexTypesetter | null
  ) => {
    log('activated; typesetter available:', !!typesetter);

    // per-cell animation handles / visibility observers / hook guards
    const handles = new WeakMap<any, any>();
    const observers = new WeakMap<any, IntersectionObserver>();
    const waiters = new WeakMap<any, MutationObserver>();
    const hooked = new WeakSet<any>();

    const disposeHandle = (cell: any): void => {
      const entry = handles.get(cell);
      entry?.watchdog?.disconnect();
      entry?.handle?.dispose();
      handles.delete(cell);
      waiters.get(cell)?.disconnect();
      waiters.delete(cell);
    };

    const process = (cell: any, attempt: number = 0): void => {
      try {
        disposeHandle(cell);
        if (cell.isDisposed || !cell.rendered) {
          log('process: cell disposed or unrendered, skipping');
          return;
        }
        // The cell is on a slide: the slideshow has already placed the
        // animation inside it (plugin.ts, placeAnimationInCell) and owns that
        // node until the show ends. Injecting here as well leaves the slide
        // with two copies of the drawing, and the copy this side injects has
        // not had Reveal's `.custom` opt-out applied to its fragments — so it
        // is also the one that never appears. Any DOM change inside the deck
        // can wake this observer, which is exactly when it used to happen.
        if (cell.node.closest('.reveal')) {
          log('process: cell is on a slide, leaving it to the slideshow');
          return;
        }
        const rendered = cell.node.querySelector(
          RENDERED_SELECTOR
        ) as HTMLElement | null;
        if (!rendered) {
          // Renderer output not in the DOM yet. On slow hosts (e.g. DIVE)
          // this can take well over 5s, so don't poll with a deadline —
          // watch the cell node and continue whenever the output appears.
          log('process: waiting for rendered markdown (observer)');
          waiters.get(cell)?.disconnect();
          const waiter = new MutationObserver(() => {
            if (cell.isDisposed) {
              waiter.disconnect();
              waiters.delete(cell);
              return;
            }
            if (cell.node.querySelector(RENDERED_SELECTOR)) {
              waiter.disconnect();
              waiters.delete(cell);
              process(cell, attempt + 1);
            }
          });
          waiters.set(cell, waiter);
          waiter.observe(cell.node, { childList: true, subtree: true });
          return;
        }
        // remove a previous injection (e.g. cell was re-rendered)
        cell.node
          .querySelectorAll(`.${ANIMATION_CLASS}`)
          .forEach((el: Element) => el.remove());

        const src: string = cell.model?.sharedModel?.getSource() ?? '';
        const extracted = extractAnimateDiv(src);
        if (!extracted) {
          return;
        }
        const animDiv = extracted.div;
        log('process: injecting animation block (attempt', attempt + ')');

        const container = document.createElement('div');
        container.classList.add(ANIMATION_CLASS);
        container.title = 'Double-click to replay the animation';
        container.appendChild(animDiv);

        // Swap the sanitized leftovers for the live animation block, keeping
        // the rest of the cell (headings, prose) intact.
        const leftover =
          findLeftoverText(cell.node, extracted.text, animDiv) ??
          findSanitizedLeftover(rendered, extracted.kind);
        if (leftover) {
          leftover.replaceWith(container);
        } else if (extracted.kind === 'directive') {
          // jupyterlab-myst renders markdown with React and restores its own
          // DOM after any outside change, so anything injected into the
          // rendered output is wiped immediately (the watchdog and React end
          // up fighting in a loop). Mount on the cell node instead — outside
          // React's tree — so the animation survives. myst still shows its
          // "Unknown Directive" notice above it, since that block belongs to
          // React; see the README note recommending the `data-animate` form
          // in myst environments.
          log('process: myst-managed output, mounting outside the React tree');
          cell.node.appendChild(container);
        } else {
          rendered.appendChild(container);
        }
        // drop stray closing ':::' paragraphs from the directive syntax
        rendered.querySelectorAll('p').forEach(p => {
          if ((p.textContent || '').trim() === ':::') {
            p.remove();
          }
        });

        // Math inside the injected block was never seen by the markdown
        // renderer, so typeset it now. With the MathJax 4 typesetter this
        // yields SVG with data-latex attributes, so animation configs can
        // target formula parts via mj[...] / \class / \cssId selectors.
        if (typesetter) {
          try {
            typesetter.typeset(container);
          } catch (e) {
            console.warn('sliveshow-nb: MathJax typeset failed:', e);
          }
        }

        // dynamic import keeps svg.js out of the critical startup path
        // (same pattern as the Reveal plugins in plugin.ts)
        import('./rajgoel/animateStandalone.js')
          .then((mod: any) => {
            if (cell.isDisposed || !cell.rendered) {
              return;
            }
            if (!animDiv.isConnected) {
              // JupyterLab re-renders markdown cells shortly after startup,
              // which wipes the injection between injecting and the driver
              // chunk loading — re-inject and try again.
              log('animate: injection wiped by re-render, retrying');
              if (attempt < 25) {
                setTimeout(() => process(cell, attempt + 1), 300);
              }
              return;
            }
            const handle = mod.animateContainer(animDiv);
            log('animate: driver started:', !!handle);
            // Watchdog: if a later re-render removes the injected block,
            // re-inject so the animation survives edits/re-typesetting.
            const watchdog = new MutationObserver(() => {
              if (!container.isConnected) {
                watchdog.disconnect();
                if (cell.isDisposed || !cell.rendered) {
                  return;
                }
                if (cell.node.isConnected) {
                  log('watchdog: injection removed, re-injecting');
                  process(cell);
                } else {
                  // the whole cell left the DOM (windowing/slideshow);
                  // re-inject when it becomes visible again
                  disposeHandle(cell);
                  scheduleProcess(cell);
                }
              }
            });
            watchdog.observe(cell.node, { childList: true, subtree: true });
            handles.set(cell, { handle, watchdog });
          })
          .catch((e: any) => {
            console.error('sliveshow-nb: failed to load animation driver:', e);
          });
      } catch (e) {
        console.error('sliveshow-nb: process failed:', e);
      }
    };

    // Defer processing until the cell is actually in the DOM and visible:
    // windowed notebooks keep off-screen cells detached (MathJax cannot
    // measure them), and this also means animations start when the reader
    // scrolls to them.
    const scheduleProcess = (cell: any): void => {
      observers.get(cell)?.disconnect();
      observers.delete(cell);
      if (cell.node.isConnected) {
        process(cell);
        return;
      }
      log('schedule: cell detached, waiting for visibility');
      const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            observers.get(cell)?.disconnect();
            observers.delete(cell);
            process(cell);
            break;
          }
        }
      });
      observer.observe(cell.node);
      observers.set(cell, observer);
    };

    const hookCell = (cell: any): void => {
      try {
        if (cell?.model?.type !== 'markdown' || hooked.has(cell)) {
          return;
        }
        hooked.add(cell);
        cell.node.addEventListener(RELEASED_EVENT, () => {
          if (!cell.isDisposed && cell.rendered) {
            scheduleProcess(cell);
          }
        });
        const src: string = cell.model?.sharedModel?.getSource() ?? '';
        if (src.includes('data-animate') || src.includes(':::{svg-animate}')) {
          log('hooked animated markdown cell; rendered:', cell.rendered);
        }
        cell.renderedChanged?.connect(() => {
          if (cell.rendered) {
            scheduleProcess(cell);
          } else {
            disposeHandle(cell);
          }
        });
        void Promise.resolve(cell.ready).then(() => {
          if (!cell.isDisposed && cell.rendered) {
            scheduleProcess(cell);
          }
        });
      } catch (e) {
        console.error('sliveshow-nb: hookCell failed:', e);
      }
    };

    const hookPanel = (panel: NotebookPanel): void => {
      void panel.context.ready.then(() => {
        log(
          'hooking panel:',
          panel.context.path,
          '— cells:',
          panel.content.widgets.length
        );
        panel.content.widgets.forEach(hookCell);
        panel.model?.cells.changed.connect(() => {
          // widgets for newly added cells exist by the next frame
          requestAnimationFrame(() => {
            if (!panel.isDisposed) {
              panel.content.widgets.forEach(hookCell);
            }
          });
        });
      });
    };

    tracker.forEach(hookPanel);
    tracker.widgetAdded.connect((_, panel) => hookPanel(panel));
  }
};

export default plugin;
