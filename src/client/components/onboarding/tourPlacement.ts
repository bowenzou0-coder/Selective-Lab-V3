/**
 * Pure placement math for the onboarding tour card: where the card sits relative to the
 * spotlighted nav item and where its caret points. Kept DOM-free so it can be unit-tested at
 * 390px (mobile bottom nav), 768px (tablet) and desktop (left sidebar) widths.
 */

export interface TourRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface TourViewport {
  w: number;
  h: number;
}

export type TourCaretSide = 'left' | 'right' | 'top' | 'bottom' | null;

export interface TourPlacement {
  /** Fixed-position style for the card (px numbers, or % strings for the centred modal). */
  style: {
    top?: number | string;
    bottom?: number;
    left: number | string;
    width: number;
    transform: string;
  };
  /** Cap for the card height so it never runs off-screen. */
  maxBodyHeight: number;
  caretSide: TourCaretSide;
  /** Caret's left (top/bottom side) or top (left side) offset inside the card, in px. */
  caretOffset: number;
  /** True when the card widens into a landscape shape to fit tighter vertical space without scrolling. */
  compactWide?: boolean;
  /** Set when the card floats over a tall target instead of docking beside it. */
  floating?: 'top' | 'bottom';
}

/** Breathing room between the card and the viewport edge. */
export const TOUR_EDGE = 16;
/** The caret is a 14px square rotated 45°; it overlaps the card edge by half its size. */
export const TOUR_CARET_SIZE = 14;
/** Keep the caret clear of the card's 20px corner radius. */
export const TOUR_CARET_INSET = 22;
/** Gap between the spotlight ring and the caret tip. */
export const TOUR_GAP = 14;
/** Spotlight padding around the target. */
export const TOUR_SPOTLIGHT_PAD = 6;

const SIDEBAR_BREAKPOINT = 768;
const SIDEBAR_MAX_LEFT = 280;
const SIDEBAR_MAX_WIDTH = 280;
const MIN_BODY_HEIGHT = 160;
/** Minimum vertical clearance required to dock a standard-width card above/below without clipping. */
const ESTIMATED_CARD_HEIGHT = 300;
/** Minimum vertical clearance required to dock a wider landscape card above/below without clipping. */
const COMPACT_WIDE_CARD_HEIGHT = 235;
/** Wider landscape card width used when vertical space above/below a tall section is tight. */
const WIDE_CARD_MAX_WIDTH = 560;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/** Spotlight box around a measured target, padded and kept inside the viewport on every side. */
export function padTargetRect(raw: TourRect, viewport: TourViewport, pad = TOUR_SPOTLIGHT_PAD): TourRect {
  const left = Math.max(4, raw.left - pad);
  const top = Math.max(4, raw.top - pad);
  const right = Math.min(viewport.w - 4, raw.left + raw.width + pad);
  const bottom = Math.min(viewport.h - 4, raw.top + raw.height + pad);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export function tourCardWidth(viewport: TourViewport, centered: boolean): number {
  return Math.max(0, Math.min(centered ? 460 : 410, viewport.w - TOUR_EDGE * 2));
}

export function tourWideCardWidth(viewport: TourViewport): number {
  return Math.max(0, Math.min(WIDE_CARD_MAX_WIDTH, viewport.w - TOUR_EDGE * 2));
}

/** Caret offset along the card edge so the caret's centre lines up with `targetCenter`. */
export function caretOffsetFor(targetCenter: number, cardStart: number, cardSize: number): number {
  const half = TOUR_CARET_SIZE / 2;
  return clamp(targetCenter - cardStart - half, TOUR_CARET_INSET, cardSize - TOUR_CARET_INSET - TOUR_CARET_SIZE);
}

/** Card start that centres the card on `targetCenter` without leaving the viewport. */
function alignedStart(targetCenter: number, cardSize: number, viewportSize: number): number {
  return clamp(targetCenter - cardSize / 2, TOUR_EDGE, viewportSize - cardSize - TOUR_EDGE);
}

export function computeTourPlacement(
  target: TourRect | null,
  viewport: TourViewport,
  centered: boolean,
  measuredCardHeight?: number
): TourPlacement {
  const fullViewportHeight = Math.max(MIN_BODY_HEIGHT, viewport.h - TOUR_EDGE * 2);

  if (centered || !target) {
    return {
      style: { top: '50%', left: '50%', width: tourCardWidth(viewport, true), transform: 'translate(-50%, -50%)' },
      maxBodyHeight: fullViewportHeight,
      caretSide: null,
      caretOffset: 0,
    };
  }

  const cardWidth = tourCardWidth(viewport, false);
  const wideWidth = tourWideCardWidth(viewport);
  const centerX = target.left + target.width / 2;
  const centerY = target.top + target.height / 2;
  const isSidebar =
    viewport.w >= SIDEBAR_BREAKPOINT && target.left < SIDEBAR_MAX_LEFT && target.width < SIDEBAR_MAX_WIDTH;
  const requiredHeight = Math.min(
    fullViewportHeight,
    Math.max(ESTIMATED_CARD_HEIGHT, measuredCardHeight ?? ESTIMATED_CARD_HEIGHT)
  );

  if (isSidebar) {
    // Desktop/tablet left sidebar: card to the right, caret on its left edge.
    const left = target.left + target.width + TOUR_GAP + TOUR_CARET_SIZE / 2;
    const width = Math.max(0, Math.min(cardWidth, viewport.w - left - TOUR_EDGE));
    const top = clamp(centerY - 40, TOUR_EDGE, viewport.h - requiredHeight - TOUR_EDGE);
    return {
      style: { top, left, width, transform: 'none' },
      maxBodyHeight: Math.max(requiredHeight, viewport.h - top - TOUR_EDGE),
      caretSide: 'left',
      caretOffset: caretOffsetFor(centerY, top, requiredHeight),
    };
  }

  const spaceAbove = target.top - TOUR_GAP - TOUR_CARET_SIZE / 2 - TOUR_EDGE;
  const spaceBelow = viewport.h - (target.top + target.height) - TOUR_GAP - TOUR_CARET_SIZE / 2 - TOUR_EDGE;
  const preferAbove = target.top > viewport.h * 0.58;

  // 1) Standard width fits cleanly above or below with zero clipping/scrolling.
  const canPlaceAboveStd = spaceAbove >= requiredHeight;
  const canPlaceBelowStd = spaceBelow >= requiredHeight;
  if (canPlaceAboveStd || canPlaceBelowStd) {
    const placeAbove = (preferAbove && canPlaceAboveStd) || (!canPlaceBelowStd && canPlaceAboveStd);
    const left = alignedStart(centerX, cardWidth, viewport.w);
    const caretOffset = caretOffsetFor(centerX, left, cardWidth);
    if (placeAbove) {
      return {
        style: { bottom: viewport.h - target.top + TOUR_GAP + TOUR_CARET_SIZE / 2, left, width: cardWidth, transform: 'none' },
        maxBodyHeight: Math.max(requiredHeight, spaceAbove),
        caretSide: 'bottom',
        caretOffset,
      };
    }
    const top = target.top + target.height + TOUR_GAP + TOUR_CARET_SIZE / 2;
    return {
      style: { top, left, width: cardWidth, transform: 'none' },
      maxBodyHeight: Math.max(requiredHeight, spaceBelow),
      caretSide: 'top',
      caretOffset,
    };
  }

  // 2) Tight vertical space: widen into a landscape shape so text wraps to fewer lines and fits unclipped.
  const compactNeeded = Math.min(
    fullViewportHeight,
    Math.max(COMPACT_WIDE_CARD_HEIGHT, measuredCardHeight ?? COMPACT_WIDE_CARD_HEIGHT)
  );
  const canPlaceAboveWide = wideWidth > cardWidth && spaceAbove >= compactNeeded;
  const canPlaceBelowWide = wideWidth > cardWidth && spaceBelow >= compactNeeded;
  if (canPlaceAboveWide || canPlaceBelowWide) {
    const placeAbove = (preferAbove && canPlaceAboveWide) || (!canPlaceBelowWide && canPlaceAboveWide);
    const left = alignedStart(centerX, wideWidth, viewport.w);
    const caretOffset = caretOffsetFor(centerX, left, wideWidth);
    if (placeAbove) {
      return {
        style: { bottom: viewport.h - target.top + TOUR_GAP + TOUR_CARET_SIZE / 2, left, width: wideWidth, transform: 'none' },
        maxBodyHeight: Math.max(compactNeeded, spaceAbove),
        caretSide: 'bottom',
        caretOffset,
        compactWide: true,
      };
    }
    const top = target.top + target.height + TOUR_GAP + TOUR_CARET_SIZE / 2;
    return {
      style: { top, left, width: wideWidth, transform: 'none' },
      maxBodyHeight: Math.max(compactNeeded, spaceBelow),
      caretSide: 'top',
      caretOffset,
      compactWide: true,
    };
  }

  // 2.5) Tall split-pane target (e.g. left passage or right answer pane): dock cleanly in the opposite pane.
  const sideGap = TOUR_GAP + TOUR_CARET_SIZE / 2;
  const spaceRight = viewport.w - (target.left + target.width) - sideGap - TOUR_EDGE;
  const spaceLeft = target.left - sideGap - TOUR_EDGE;
  const minSideWidth = 310;
  if (spaceRight >= minSideWidth || spaceLeft >= minSideWidth) {
    const placeRight = spaceRight >= spaceLeft;
    const width = Math.min(cardWidth, placeRight ? spaceRight : spaceLeft);
    const left = placeRight
      ? target.left + target.width + sideGap
      : target.left - sideGap - width;
    const top = clamp(centerY - requiredHeight / 2, TOUR_EDGE, viewport.h - requiredHeight - TOUR_EDGE);
    return {
      style: { top, left, width, transform: 'none' },
      maxBodyHeight: Math.max(requiredHeight, viewport.h - top - TOUR_EDGE),
      caretSide: placeRight ? 'left' : 'right',
      caretOffset: caretOffsetFor(centerY, top, requiredHeight),
    };
  }

  // 3) Tall section covers most of the viewport: float the full unclipped card cleanly near the bottom
  // (or top if the target sits flush at the bottom) so the learner NEVER has to scroll inside the box.
  const floatWidth = Math.max(cardWidth, wideWidth);
  const left = alignedStart(centerX, floatWidth, viewport.w);
  // Phones keep the card at the bottom so the sticky header and pane switcher stay usable.
  const pinTop = viewport.w >= SIDEBAR_BREAKPOINT && target.top > viewport.h * 0.45 && spaceAbove >= spaceBelow;
  return {
    style: pinTop
      ? { top: TOUR_EDGE, left, width: floatWidth, transform: 'none' }
      : { bottom: TOUR_EDGE, left, width: floatWidth, transform: 'none' },
    maxBodyHeight: fullViewportHeight,
    caretSide: null,
    caretOffset: 0,
    compactWide: true,
    floating: pinTop ? 'top' : 'bottom',
  };
}
