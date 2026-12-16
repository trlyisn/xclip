import {
  NativePasteButton,
  NativeQrScannerView,
  copyImageFromFile,
  isNativeAvailable,
  isNativePasteButtonAvailable,
  isNativeQrScannerAvailable,
  prepareImageFromFile,
  setPrivacyShieldEnabled,
  type NativePasteButtonProps,
  type NativePasteErrorEvent,
  type NativePasteEvent,
  type NativeQrCodeScannedEvent,
  type NativeQrPermissionDeniedEvent,
  type NativeQrScannerViewProps,
  type PreparedImage,
} from '../../modules/clip-native/src';

export {
  NativePasteButton,
  NativeQrScannerView,
  isNativeAvailable,
  isNativePasteButtonAvailable,
  isNativeQrScannerAvailable,
};

export type {
  NativePasteButtonProps,
  NativePasteErrorEvent,
  NativePasteEvent,
  NativeQrCodeScannedEvent,
  NativeQrPermissionDeniedEvent,
  NativeQrScannerViewProps,
  PreparedImage,
};

export async function syncPrivacyShieldToNative(enabled: boolean): Promise<void> {
  try {
    await setPrivacyShieldEnabled(enabled);
  } catch {
    // Non-native / Jest environment
  }
}

export async function copyImageFileToClipboard(fileUri: string): Promise<boolean> {
  try {
    return await copyImageFromFile(fileUri);
  } catch {
    return false;
  }
}

export async function prepareImageFile(
  inputUri: string,
  limits: { maxBytes: number; maxDimension: number; thumbMaxDimension: number }
): Promise<PreparedImage> {
  return prepareImageFromFile(
    inputUri,
    limits.maxBytes,
    limits.maxDimension,
    limits.thumbMaxDimension
  );
}
