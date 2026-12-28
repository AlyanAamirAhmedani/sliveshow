// Finding a place in the show: by cell, not by slide number, because the
// numbers change whenever a cell is added, moved or deleted.

import { IAnchor, ISlideshowSession } from './session';

/**
 * How many fragments of `section` have to be shown for `node` to be readable.
 *
 * A cell marked "fragment" becomes a `.fragment`, which Reveal keeps hidden
 * until it is stepped through. Jumping to a slide without also stepping its
 * fragments therefore lands on a slide that looks empty or half-written —
 * the "Generations of programming languages" slide in the lecture is five
 * fragments under one heading, so it showed the heading and nothing else.
 *
 * Returns the index to pass to `Reveal.slide()`: -1 for "none of them".
 */
export const fragmentIndexFor = (
  section: HTMLElement,
  node: HTMLElement | undefined
): number => {
  const fragments = Array.from(
    section.querySelectorAll('.fragment')
  ) as HTMLElement[];
  if (!fragments.length) {
    return -1;
  }
  if (!node) {
    return fragments.length - 1;
  }
  let index = -1;
  fragments.forEach((fragment, i) => {
    const atOrBefore =
      fragment === node ||
      fragment.contains(node) ||
      // eslint-disable-next-line no-bitwise
      (fragment.compareDocumentPosition(node) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
        0;
    if (atOrBefore) {
      const declared = Number(fragment.getAttribute('data-fragment-index'));
      index = Math.max(index, Number.isNaN(declared) ? i : declared);
    }
  });
  return index;
};

/** Scroll `section` so `node` is in view, without moving the page. */
export const scrollNodeIntoView = (
  section: HTMLElement,
  node: HTMLElement | undefined
): void => {
  if (!node || section.scrollHeight <= section.clientHeight + 2) {
    return;
  }
  const target = node.getBoundingClientRect();
  const frame = section.getBoundingClientRect();
  if (target.top >= frame.top && target.bottom <= frame.bottom) {
    return;
  }
  const delta = target.top - frame.top - 16;
  section.scrollTop = Math.max(
    0,
    Math.min(delta + section.scrollTop, section.scrollHeight)
  );
};

/** Note where the show is; see `IAnchor`. */
export const captureAnchor = (session: ISlideshowSession): IAnchor => {
  const indices = Array.from(session.sections.keys()).sort((a, b) => a - b);
  const idOf = (index: number): string => session.cellIds.get(index) ?? '';
  const current = session.reveal?.getCurrentSlide() as HTMLElement | undefined;
  const here = indices.filter(index => session.sections.get(index) === current);
  const shown: IAnchor['shown'] = [];
  here.forEach(index => {
    const node = session.cellNodes.get(index);
    if (node?.closest('.fragment')?.classList.contains('visible')) {
      shown.push({ id: idOf(index), nth: -1 });
    }
    node?.querySelectorAll('.fragment').forEach((el, nth) => {
      if (el.classList.contains('visible')) {
        shown.push({ id: idOf(index), nth });
      }
    });
  });
  return {
    here: here.map(idOf),
    all: indices.map(idOf),
    shown,
    scrollTop: current?.scrollTop ?? 0
  };
};

/** Go back to where `anchor` was, or to the nearest slide still there. */
export const restoreAnchor = (
  session: ISlideshowSession,
  anchor: IAnchor
): void => {
  const reveal = session.reveal;
  if (!reveal) {
    return;
  }
  const indexOf = new Map<string, number>();
  session.cellIds.forEach((id, index) => indexOf.set(id, index));
  const has = (id: string): boolean =>
    session.sections.has(indexOf.get(id) ?? -1);
  const follow = session.follow;
  session.follow = null;

  let id = anchor.here.find(has);
  if (follow && has(follow)) {
    id = follow;
  }
  if (id === undefined) {
    // Everything on the slide was deleted: the slide before it.
    const from = anchor.all.indexOf(anchor.here[0]);
    id = anchor.all.slice(0, Math.max(from, 0)).reverse().find(has);
  }
  const section =
    id === undefined ? undefined : session.sections.get(indexOf.get(id)!);
  if (!section) {
    reveal.slide(0);
    return;
  }
  let f = -1;
  anchor.shown.forEach(({ id: owner, nth }) => {
    const index = indexOf.get(owner);
    const node = index === undefined ? undefined : session.cellNodes.get(index);
    const el =
      nth < 0
        ? node?.closest('.fragment')
        : node?.querySelectorAll('.fragment')[nth];
    if (el && section.contains(el)) {
      f = Math.max(f, Number(el.getAttribute('data-fragment-index')) || 0);
    }
  });
  const followed = follow ? session.cellNodes.get(indexOf.get(follow)!) : null;
  if (followed) {
    f = Math.max(f, fragmentIndexFor(section, followed));
  }
  const { h, v } = reveal.getIndices(section as any);
  reveal.slide(h, v, f);
  if (!follow && id !== undefined && anchor.here.includes(id)) {
    section.scrollTop = anchor.scrollTop;
  }
  if (followed) {
    scrollNodeIntoView(section, followed);
  }
};
