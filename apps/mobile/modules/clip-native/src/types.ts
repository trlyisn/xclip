import type { StyleProp, ViewStyle } from 'react-native';

export interface NativeDerivedVaultKeys {
  vaultId: string;
  authSecret: string;
  encKeyB64: string;
  dedupKeyB64: string;
}

export interface NativePairingDerivedKeys {
  claimVerifierB64: string;
  verifierHashHex: string;
  wrapKeyB64: string;
}

export interface NativeFileCryptoResult {
  byteSize: number;
}

export interface PreparedImage {
  uri: string;
  thumbUri: string;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/png';
  byteSize: number;
  thumbByteSize: number;
  downscaled: boolean;
}

export type NativePasteDisplayMode = 'iconAndLabel' | 'iconOnly' | 'labelOnly';

export type NativePasteCornerStyle =
  | 'capsule'
  | 'dynamic'
  | 'small'
  | 'medium'
  | 'large';

export interface NativePasteTextEvent {
  kind: 'text';
  text: string;
}

export interface NativePasteImageEvent extends PreparedImage {
  kind: 'image';
}

export type NativePasteEvent = NativePasteTextEvent | NativePasteImageEvent;

export interface NativePasteErrorEvent {
  message: string;
}

export interface NativePasteButtonProps {
  accentColor?: string;
  foregroundColor?: string;
  displayMode?: NativePasteDisplayMode;
  cornerStyle?: NativePasteCornerStyle;
  maxBytes?: number;
  maxDimension?: number;
  thumbMaxDimension?: number;
  onPaste?: (event: NativePasteEvent) => void;
  onPasteError?: (event: NativePasteErrorEvent) => void;
  style?: StyleProp<ViewStyle>;
}

export interface NativeQrCodeScannedEvent {
  data: string;
}

export interface NativeQrPermissionDeniedEvent {
  status: 'denied' | 'restricted' | 'unavailable';
}

export interface NativeQrScannerViewProps {
  active?: boolean;
  onCodeScanned?: (event: NativeQrCodeScannedEvent) => void;
  onPermissionDenied?: (event: NativeQrPermissionDeniedEvent) => void;
  style?: StyleProp<ViewStyle>;
}

export interface ClipNativeModuleSpec {
  deriveVaultKeys(vaultKeyB64: string): Promise<NativeDerivedVaultKeys>;
  encryptText(encKeyB64: string, plaintext: string, aad: string): Promise<string>;
  decryptText(encKeyB64: string, envelope: string, aad: string): Promise<string>;
  encryptFile(
    encKeyB64: string,
    inputUri: string,
    outputUri: string,
    aad: string,
  ): Promise<NativeFileCryptoResult>;
  decryptFile(
    encKeyB64: string,
    inputUri: string,
    outputUri: string,
    aad: string,
  ): Promise<NativeFileCryptoResult>;
  hmacDedup(dedupKeyB64: string, normalizedText: string): Promise<string>;
  pbkdf2PairingDerive(
    pin: string,
    saltB64: string,
    iterations: number,
  ): Promise<NativePairingDerivedKeys>;
  prepareImageFromFile(
    inputUri: string,
    maxBytes: number,
    maxDimension: number,
    thumbMaxDimension: number,
  ): Promise<PreparedImage>;
  copyImageFromFile(fileUri: string): Promise<boolean>;
  randomBytesB64(count: number): Promise<string>;
  setPrivacyShieldEnabled(enabled: boolean): Promise<void>;
}
