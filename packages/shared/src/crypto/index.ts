import type { CryptoAdapter } from '../types';
import { nobleCryptoAdapter } from './nobleFallback';
import { isWebCryptoAvailable, webCryptoAdapter } from './webCrypto';

export * from './protocol';
export {
  createWebCryptoAdapter,
  isWebCryptoAvailable,
  webCryptoAdapter,
} from './webCrypto';
export {
  createNobleCryptoAdapter,
  nobleCryptoAdapter,
  type NobleAdapterOptions,
} from './nobleFallback';

export function getDefaultCryptoAdapter(): CryptoAdapter {
  return isWebCryptoAvailable() ? webCryptoAdapter : nobleCryptoAdapter;
}
