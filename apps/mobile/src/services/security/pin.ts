import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

const PIN_STORAGE_KEY = 'xclip.security.pin.v1';

interface StoredPinRecord {
  version: 1;
  salt: string;
  hash: string;
}

export function validatePinFormat(pin: string): boolean {
  return /^\d{4,8}$/.test(pin);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hashSaltedPin(salt: string, pin: string): Promise<string> {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `xclip:pin:v1:${salt}:${pin}`
  );
}

export async function hasPinConfigured(): Promise<boolean> {
  try {
    const raw = await SecureStore.getItemAsync(PIN_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredPinRecord>;
    return parsed.version === 1 && typeof parsed.salt === 'string' && typeof parsed.hash === 'string';
  } catch {
    return false;
  }
}

export async function setPin(pin: string): Promise<void> {
  if (!validatePinFormat(pin)) {
    throw new Error('PIN must be 4 to 8 digits');
  }
  const saltBytes = await Crypto.getRandomBytesAsync(16);
  const salt = bytesToHex(saltBytes);
  const hash = await hashSaltedPin(salt, pin);
  const record: StoredPinRecord = { version: 1, salt, hash };
  await SecureStore.setItemAsync(PIN_STORAGE_KEY, JSON.stringify(record));
}

export async function verifyPin(pin: string): Promise<boolean> {
  if (!validatePinFormat(pin)) return false;
  try {
    const raw = await SecureStore.getItemAsync(PIN_STORAGE_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<StoredPinRecord>;
    if (parsed.version !== 1 || !parsed.salt || !parsed.hash) return false;
    const candidate = await hashSaltedPin(parsed.salt, pin);
    return timingSafeEqualString(candidate, parsed.hash);
  } catch {
    return false;
  }
}

export async function clearPin(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(PIN_STORAGE_KEY);
  } catch {
    // Ignore deletion errors if key does not exist
  }
}
