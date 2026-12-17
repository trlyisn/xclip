export interface ModalSheetGeometry {
  isLandscape: boolean;
  maxHeight: number;
  maxWidth: number | undefined;
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomLeftRadius: number;
  borderBottomRightRadius: number;
  scrollPaddingBottom: number;
}

/**
 * Computes portrait flush-bottom sheet vs landscape centered card geometry
 * so modal sheets never clip top content or leave awkward gaps above the Home Indicator.
 */
export function computeModalSheetGeometry(params: {
  width: number;
  height: number;
  insetBottom: number;
}): ModalSheetGeometry {
  const { width, height, insetBottom } = params;
  const safeBottom = Math.max(0, insetBottom);
  const isLandscape = width > height;

  if (isLandscape) {
    return {
      isLandscape: true,
      maxHeight: Math.round(height * 0.92),
      maxWidth: 580,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      borderBottomLeftRadius: 24,
      borderBottomRightRadius: 24,
      scrollPaddingBottom: Math.max(safeBottom, 16) + 24,
    };
  }

  return {
    isLandscape: false,
    maxHeight: Math.round(height * 0.88),
    maxWidth: undefined,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    scrollPaddingBottom: safeBottom + 36,
  };
}
