import type { TourPlacement } from "./types";

export type RectLike = {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type TooltipCoordinates = {
  top: number;
  left: number;
  placement: TourPlacement;
};

const VIEWPORT_MARGIN = 14;
const TARGET_GAP = 14;

/**
 * Computes optimal non-clipping viewport coordinates for a floating tour tooltip
 * relative to a target element's bounding rect. Falls back to center when needed.
 */
export function computeTooltipPosition(params: {
  targetRect: RectLike | null;
  tooltipWidth: number;
  tooltipHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  preferred?: TourPlacement;
}): TooltipCoordinates {
  const { targetRect, tooltipWidth, tooltipHeight, viewportWidth, viewportHeight } = params;
  const preferred = params.preferred ?? "bottom";

  const clampedW = Math.min(tooltipWidth, Math.max(240, viewportWidth - VIEWPORT_MARGIN * 2));
  const clampedH = Math.min(tooltipHeight, Math.max(120, viewportHeight - VIEWPORT_MARGIN * 2));

  const centerCoords = (): TooltipCoordinates => ({
    top: Math.max(VIEWPORT_MARGIN, Math.round((viewportHeight - clampedH) / 2)),
    left: Math.max(VIEWPORT_MARGIN, Math.round((viewportWidth - clampedW) / 2)),
    placement: "center",
  });

  if (!targetRect || preferred === "center") {
    return centerCoords();
  }

  const spaceTop = targetRect.top - VIEWPORT_MARGIN;
  const spaceBottom = viewportHeight - targetRect.bottom - VIEWPORT_MARGIN;
  const spaceLeft = targetRect.left - VIEWPORT_MARGIN;
  const spaceRight = viewportWidth - targetRect.right - VIEWPORT_MARGIN;

  const fits = (side: Exclude<TourPlacement, "center">): boolean => {
    if (side === "bottom") return spaceBottom >= clampedH + TARGET_GAP;
    if (side === "top") return spaceTop >= clampedH + TARGET_GAP;
    if (side === "right") return spaceRight >= clampedW + TARGET_GAP;
    return spaceLeft >= clampedW + TARGET_GAP;
  };

  const candidates: Array<Exclude<TourPlacement, "center">> = (() => {
    switch (preferred) {
      case "top":
        return ["top", "bottom", "right", "left"];
      case "left":
        return ["left", "right", "bottom", "top"];
      case "right":
        return ["right", "left", "bottom", "top"];
      default:
        return ["bottom", "top", "right", "left"];
    }
  })();

  const chosen =
    candidates.find(fits) ??
    candidates.reduce((best, cur) => {
      const score = (s: Exclude<TourPlacement, "center">) =>
        s === "bottom" ? spaceBottom : s === "top" ? spaceTop : s === "right" ? spaceRight : spaceLeft;
      return score(cur) > score(best) ? cur : best;
    }, candidates[0]);

  const clampX = (x: number) =>
    Math.max(VIEWPORT_MARGIN, Math.min(viewportWidth - clampedW - VIEWPORT_MARGIN, Math.round(x)));
  const clampY = (y: number) =>
    Math.max(VIEWPORT_MARGIN, Math.min(viewportHeight - clampedH - VIEWPORT_MARGIN, Math.round(y)));

  const targetCenterX = targetRect.left + targetRect.width / 2;
  const targetCenterY = targetRect.top + targetRect.height / 2;

  if (chosen === "bottom") {
    return {
      top: clampY(targetRect.bottom + TARGET_GAP),
      left: clampX(targetCenterX - clampedW / 2),
      placement: "bottom",
    };
  }
  if (chosen === "top") {
    return {
      top: clampY(targetRect.top - clampedH - TARGET_GAP),
      left: clampX(targetCenterX - clampedW / 2),
      placement: "top",
    };
  }
  if (chosen === "right") {
    return {
      top: clampY(targetCenterY - clampedH / 2),
      left: clampX(targetRect.right + TARGET_GAP),
      placement: "right",
    };
  }
  return {
    top: clampY(targetCenterY - clampedH / 2),
    left: clampX(targetRect.left - clampedW - TARGET_GAP),
    placement: "left",
  };
}
