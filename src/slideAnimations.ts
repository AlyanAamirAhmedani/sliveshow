// The drawing of an animated cell, while that cell is on a slide.

import {
  ANIMATION_CLASS,
  RELEASED_EVENT,
  RENDERED_SELECTOR,
  extractAnimateDiv,
  findLeftoverText,
  findSanitizedLeftover,
  IExtractedAnimation
} from './notebookAnimate';
import { IPlacedAnimation, ISlideshowSession } from './session';

/**
 * Put the raw animation block where it belongs inside a rendered markdown
 * cell, leaving the rest of the cell untouched.
 *
 * Three possible targets, in order of confidence:
 *  1. the container the notebook-view plugin already injected — it marks
 *     exactly where the block goes, and swapping it also hands the block
 *     over from the standalone driver to Reveal's Animate plugin;
 *  2. whatever JupyterLab's sanitizer left of the block;
 *  3. nothing recognisable — append, so the animation is at least present.
 */
const placeAnimationInCell = (
  cellNode: HTMLElement,
  extracted: IExtractedAnimation
): void => {
  const { div, kind, text } = extracted;
  if (!cellNode.contains(div)) {
    const injected = cellNode.querySelector(`.${ANIMATION_CLASS}`);
    const rendered = cellNode.querySelector(
      RENDERED_SELECTOR
    ) as HTMLElement | null;
    const spot =
      injected ??
      findLeftoverText(cellNode, text, div) ??
      (rendered ? findSanitizedLeftover(rendered, kind) : null);
    if (spot) {
      spot.replaceWith(div);
    } else {
      (rendered ?? cellNode).appendChild(div);
    }
  } else {
    // The cell was rendered (again) after the block went in: the text the
    // renderer leaves of the drawing marks where the block belongs.
    const leftover = findLeftoverText(cellNode, text, div);
    leftover?.replaceWith(div);
  }

  // Leave exactly one animation in the cell. The notebook view injects its
  // own container whenever the cell re-renders, and under jupyterlab-myst
  // that can land after the deck has placed this one — two drawings on the
  // slide, only one of them with the fragment fix. This block is now the
  // only one; notebookAnimate.ts stops injecting while the cell is on a
  // slide, and this clears anything that arrived before it did.
  cellNode.querySelectorAll(`.${ANIMATION_CLASS}`).forEach(el => el.remove());
  Array.from(cellNode.querySelectorAll('[data-animate]')).forEach(el => {
    if (el !== div && !el.contains(div)) {
      el.remove();
    }
  });
};

/**
 * Make sure an animated cell on a slide shows its drawing, once.
 *
 * Returns true when the drawing is new to the deck - the first time, or
 * after the cell's source was edited - and has yet to be animated.
 */
export const settleAnimation = (
  session: ISlideshowSession,
  cell: any
): boolean => {
  const node = cell.node as HTMLElement;
  const source = String(cell.model.sharedModel.getSource() ?? '');
  const placed = session.animations.get(node);
  if (placed && placed.source === source) {
    placeAnimationInCell(node, placed);
    return false;
  }
  if (placed) {
    placed.div.remove();
    session.animations.delete(node);
  }
  const extracted = extractAnimateDiv(source);
  if (!extracted) {
    return false;
  }
  // Reveal fades anything classed `fragment` to opacity 0 until its step,
  // and for SVG that CSS beats the attributes svg.js animates — so an
  // element that is both a fragment and animated simply never appears
  // (Prof. Chan, 21/9). `.custom` is Reveal's own opt-out from that fade;
  // add it so the animation owns the element's opacity, and let the config's
  // `setup` block decide what it looks like before its step runs.
  extracted.div
    .querySelectorAll('.fragment')
    .forEach(el => el.classList.add('custom'));
  session.animations.set(node, { ...extracted, source });
  placeAnimationInCell(node, extracted);
  return true;
};

/** Hand the animated cells back to the notebook view, which draws its own. */
export const releaseAnimations = (
  animations: Map<HTMLElement, IPlacedAnimation>
): void => {
  animations.forEach(({ div }, node) => {
    const spot = document.createElement('div');
    spot.className = ANIMATION_CLASS;
    div.replaceWith(spot);
    node.dispatchEvent(new CustomEvent(RELEASED_EVENT));
  });
};
