// What sliveshow keeps about a running slideshow.

import { NotebookPanel } from '@jupyterlab/notebook';
import Reveal from 'reveal.js';
import { ICellTools } from './cellTools';
import { IDeckStylesheet } from './deckStyle';
import { IExtractedAnimation } from './notebookAnimate';

/** An animation block sitting in a cell of the deck. */
export interface IPlacedAnimation extends IExtractedAnimation {
  /** The cell source it was read from, to notice an edit. */
  source: string;
}

/**
 * Where the show is, in terms of cells rather than slide numbers, so that it
 * can be found again after cells were added, moved or deleted.
 */
export interface IAnchor {
  /** Ids of the cells on the current slide, in order. */
  here: string[];
  /** Ids of every cell in the deck, in order. */
  all: string[];
  /**
   * The fragments shown so far: the cell each belongs to, and its position
   * among the fragments inside that cell (-1 when it is the cell itself).
   */
  shown: Array<{ id: string; nth: number }>;
  scrollTop: number;
}

/**
 * One running slideshow.
 *
 * Everything that used to live in module-level variables is held here instead,
 * because a windowed slideshow means two notebook panels are in play at once
 * (the notebook you keep editing, and the second view that shows the deck) and
 * more than one deck can be open across notebooks.
 */
export interface ISlideshowSession {
  /** Panel whose content node holds the Reveal container. */
  deck: NotebookPanel;
  /** Panel the presenter drives. Same as `deck` for a fullscreen slideshow. */
  source: NotebookPanel;
  /** True when the deck lives in a split panel instead of fullscreen. */
  windowed: boolean;
  reveal: Reveal.Api | null;
  /** The `.reveal` element inserted into `deck.content.node`. */
  container: HTMLElement | null;
  /** Slide/Subslide/Fragment tree, kept for style clean-up on exit. */
  layout: any[];
  /** Cell index -> the `<section>` that cell ended up in. */
  sections: Map<number, HTMLElement>;
  /** Cell index -> that cell's node inside the deck, to scroll it into view. */
  cellNodes: Map<number, HTMLElement>;
  /** Index -> id of every cell of the notebook when the slides were laid out. */
  cellIds: Map<number, string>;
  /** The animation blocks on the slides, by the node of their cell. */
  animations: Map<HTMLElement, IPlacedAnimation>;
  /** `data-fragment-index` as written by the author; null where there is none. */
  fragmentIndex: WeakMap<Element, string | null>;
  /** A cell the presenter just moved: the next rebuild shows its slide. */
  follow: string | null;
  /** The cell that was clicked last, which D, D deletes. */
  clicked: HTMLElement | null;
  /** The move/delete buttons; null when switched off in the settings. */
  tools: ICellTools | null;
  /** True when Reveal's chalkboard, which has its own D key, is loaded. */
  chalkboard: boolean;
  /** True while cells can be edited on a deck beside the notebook. */
  editing: boolean;
  /** Undo slide mode; null while it is off. */
  leaveSlideMode: (() => void) | null;
  /** Take the full-screen key guard off; null while it is off. */
  dropKeyGuard: (() => void) | null;
  /**
   * Set just before navigating backwards, so the slide we land on opens at
   * its end rather than its start and reading up a long slide is continuous.
   */
  landAtBottom: boolean;
  /** The deck panel's windowing mode before we turned it off. */
  windowingMode: 'defer' | 'full' | 'none' | 'contentVisibility';
  /** The deck panel's cell viewport, where cell nodes live outside a show. */
  viewport: HTMLElement | null;
  /** Signal disconnects, listener removals, timers. */
  cleanups: Array<() => void>;
  released: boolean;
  rebuilding: boolean;
  /** True while the presenter is driving the deck rather than the notebook. */
  keysOwned: boolean;
  /** Class on the deck's `.reveal` that confines its stylesheet to it. */
  scope: string;
  /** The notebook folder's stylesheet, scoped to this deck; null if none. */
  stylesheet: IDeckStylesheet | null;
}

export type WindowingMode = ISlideshowSession['windowingMode'];
