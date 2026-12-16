import * as React from 'react';
import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { StyleProp, ViewStyle } from 'react-native';

import type {
  ClipNativeModuleSpec,
  NativeDerivedVaultKeys,
  NativeFileCryptoResult,
  NativePairingDerivedKeys,
  NativePasteButtonProps,
  NativePasteCornerStyle,
  NativePasteDisplayMode,
  NativePasteErrorEvent,
  NativePasteEvent,
  NativeQrCodeScannedEvent,
  NativeQrPermissionDeniedEvent,
  NativeQrScannerViewProps,
  PreparedImage,
} from './types';

export type {
  ClipNativeModuleSpec,
  NativeDerivedVaultKeys,
  NativeFileCryptoResult,
  NativePairingDerivedKeys,
  NativePasteButtonProps,
  NativePasteCornerStyle,
  NativePasteDisplayMode,
  NativePasteErrorEvent,
  NativePasteEvent,
  NativePasteImageEvent,
  NativePasteTextEvent,
  NativeQrCodeScannedEvent,
  NativeQrPermissionDeniedEvent,
  NativeQrScannerViewProps,
  PreparedImage,
} from './types';

const DEFAULT_PBKDF2_ITERATIONS = 300_000;
const DEFAULT_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_IMAGE_DIMENSION = 2048;
const DEFAULT_THUMB_MAX_DIMENSION = 320;

interface NativeEventPayload<T> {
  nativeEvent: T;
}

interface RawNativePasteButtonProps {
  accentColor?: string;
  foregroundColor?: string;
  displayMode?: NativePasteDisplayMode;
  cornerStyle?: NativePasteCornerStyle;
  maxBytes?: number;
  maxDimension?: number;
  thumbMaxDimension?: number;
  onPaste?: (event: NativeEventPayload<NativePasteEvent>) => void;
  onPasteError?: (event: NativeEventPayload<NativePasteErrorEvent>) => void;
  style?: StyleProp<ViewStyle>;
}

interface RawNativeQrScannerViewProps {
  active?: boolean;
  onCodeScanned?: (event: NativeEventPayload<NativeQrCodeScannedEvent>) => void;
  onPermissionDenied?: (event: NativeEventPayload<NativeQrPermissionDeniedEvent>) => void;
  style?: StyleProp<ViewStyle>;
}

function loadNativeModule(): ClipNativeModuleSpec | null {
  try {
    if (typeof requireOptionalNativeModule !== 'function') {
      return null;
    }
    return requireOptionalNativeModule<ClipNativeModuleSpec>('ClipNative') ?? null;
  } catch {
    return null;
  }
}

const nativeModule: ClipNativeModuleSpec | null = loadNativeModule();

function loadNativeView<P extends object>(
  viewName: string,
): React.ComponentType<P> | null {
  if (!nativeModule) {
    return null;
  }
  try {
    if (typeof requireNativeView !== 'function') {
      return null;
    }
    return requireNativeView<P>('ClipNative', viewName);
  } catch {
    return null;
  }
}

const RawNativePasteButtonView = loadNativeView<RawNativePasteButtonProps>(
  'NativePasteButtonView',
);
const RawNativeQrScannerView = loadNativeView<RawNativeQrScannerViewProps>(
  'NativeQrScannerView',
);

function assertNativeModule(): ClipNativeModuleSpec {
  if (!nativeModule) {
    throw new Error('ClipNative native module is not available on this platform.');
  }
  return nativeModule;
}

export function isNativeAvailable(): boolean {
  return nativeModule !== null;
}

export function isNativePasteButtonAvailable(): boolean {
  return RawNativePasteButtonView !== null;
}

export function isNativeQrScannerAvailable(): boolean {
  return RawNativeQrScannerView !== null;
}

export async function deriveVaultKeys(
  vaultKeyB64: string,
): Promise<NativeDerivedVaultKeys> {
  return assertNativeModule().deriveVaultKeys(vaultKeyB64);
}

export async function encryptText(
  encKeyB64: string,
  plaintext: string,
  aad: string,
): Promise<string> {
  return assertNativeModule().encryptText(encKeyB64, plaintext, aad);
}

export async function decryptText(
  encKeyB64: string,
  envelope: string,
  aad: string,
): Promise<string> {
  return assertNativeModule().decryptText(encKeyB64, envelope, aad);
}

export async function encryptFile(
  encKeyB64: string,
  inputUri: string,
  outputUri: string,
  aad: string,
): Promise<NativeFileCryptoResult> {
  return assertNativeModule().encryptFile(encKeyB64, inputUri, outputUri, aad);
}

export async function decryptFile(
  encKeyB64: string,
  inputUri: string,
  outputUri: string,
  aad: string,
): Promise<NativeFileCryptoResult> {
  return assertNativeModule().decryptFile(encKeyB64, inputUri, outputUri, aad);
}

export async function hmacDedup(
  dedupKeyB64: string,
  normalizedText: string,
): Promise<string> {
  return assertNativeModule().hmacDedup(dedupKeyB64, normalizedText);
}

export async function pbkdf2PairingDerive(
  pin: string,
  saltB64: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS,
): Promise<NativePairingDerivedKeys> {
  return assertNativeModule().pbkdf2PairingDerive(pin, saltB64, iterations);
}

export async function prepareImageFromFile(
  inputUri: string,
  maxBytes: number = DEFAULT_MAX_IMAGE_BYTES,
  maxDimension: number = DEFAULT_MAX_IMAGE_DIMENSION,
  thumbMaxDimension: number = DEFAULT_THUMB_MAX_DIMENSION,
): Promise<PreparedImage> {
  return assertNativeModule().prepareImageFromFile(
    inputUri,
    maxBytes,
    maxDimension,
    thumbMaxDimension,
  );
}

export async function copyImageFromFile(fileUri: string): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  return nativeModule.copyImageFromFile(fileUri);
}

export async function randomBytesB64(count: number): Promise<string> {
  return assertNativeModule().randomBytesB64(count);
}

export async function setPrivacyShieldEnabled(enabled: boolean): Promise<void> {
  if (!nativeModule) {
    return;
  }
  await nativeModule.setPrivacyShieldEnabled(enabled);
}

export const NativeCrypto = {
  isAvailable: isNativeAvailable,
  deriveVaultKeys,
  encryptText,
  decryptText,
  encryptFile,
  decryptFile,
  hmacDedup,
  pbkdf2PairingDerive,
  prepareImageFromFile,
  copyImageFromFile,
  randomBytesB64,
  setPrivacyShieldEnabled,
} as const;

export function NativePasteButton(
  props: NativePasteButtonProps,
): React.ReactElement | null {
  if (!RawNativePasteButtonView) {
    return null;
  }

  const {
    accentColor,
    foregroundColor,
    displayMode,
    cornerStyle,
    maxBytes,
    maxDimension,
    thumbMaxDimension,
    onPaste,
    onPasteError,
    style,
  } = props;

  return React.createElement(RawNativePasteButtonView, {
    accentColor,
    foregroundColor,
    displayMode,
    cornerStyle,
    maxBytes,
    maxDimension,
    thumbMaxDimension,
    style,
    onPaste: onPaste
      ? (event: NativeEventPayload<NativePasteEvent>) => {
          onPaste(event.nativeEvent);
        }
      : undefined,
    onPasteError: onPasteError
      ? (event: NativeEventPayload<NativePasteErrorEvent>) => {
          onPasteError(event.nativeEvent);
        }
      : undefined,
  });
}

export function NativeQrScannerView(
  props: NativeQrScannerViewProps,
): React.ReactElement | null {
  if (!RawNativeQrScannerView) {
    return null;
  }

  const { active = true, onCodeScanned, onPermissionDenied, style } = props;

  return React.createElement(RawNativeQrScannerView, {
    active,
    style,
    onCodeScanned: onCodeScanned
      ? (event: NativeEventPayload<NativeQrCodeScannedEvent>) => {
          onCodeScanned(event.nativeEvent);
        }
      : undefined,
    onPermissionDenied: onPermissionDenied
      ? (event: NativeEventPayload<NativeQrPermissionDeniedEvent>) => {
          onPermissionDenied(event.nativeEvent);
        }
      : undefined,
  });
}
