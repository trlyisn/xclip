import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  blobAad,
  decodeQrPairing,
  decryptClipPayload,
  encryptClipPayload,
  formatRecoveryKey,
  generateClipId,
  generateVaultKey,
  getDefaultCryptoAdapter,
  parseRecoveryKey,
  type DecryptedClipPayload,
} from '@xclip/shared';
import { describe, expect, it, vi } from 'vitest';
import { OnboardingView } from '../src/components/OnboardingView';
import { PairModal } from '../src/components/PairModal';
import { RevokedScreen } from '../src/components/RevokedScreen';

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn(async (text: string) => `data:image/png;base64,${btoa(text)}`),
  },
}));

describe('E2EE WebCrypto round-trip & Pairing UI', () => {
  it('encrypts and decrypts clip payloads and binary blobs with AAD binding', async () => {
    const crypto = getDefaultCryptoAdapter();
    const vaultKeyB64 = await generateVaultKey(crypto);
    const derived = await crypto.deriveVaultKeys(vaultKeyB64);
    const clipId = await generateClipId(crypto);

    const payload: DecryptedClipPayload = {
      v: 1,
      kind: 'text',
      text: 'Top secret token 774209',
      title: 'Production OTP',
      tags: ['auth', 'prod'],
      smartType: 'otp',
      smartMeta: { otpCode: '774209' },
    };

    const enc = await encryptClipPayload(
      crypto,
      derived.encKeyB64,
      derived.vaultId,
      clipId,
      payload,
    );
    expect(enc.startsWith('v1.')).toBe(true);

    const dec = await decryptClipPayload(
      crypto,
      derived.encKeyB64,
      derived.vaultId,
      clipId,
      enc,
    );
    expect(dec).toEqual(payload);

    // Wrong clipId AAD must reject decryption
    await expect(
      decryptClipPayload(crypto, derived.encKeyB64, derived.vaultId, 'wrong-clip-id', enc),
    ).rejects.toThrow();

    // Binary image blob round-trip with blobAad
    const rawImage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const encBlob = await crypto.encryptBytes(
      derived.encKeyB64,
      rawImage,
      blobAad(derived.vaultId, clipId, 'full'),
    );
    expect(encBlob[0]).toBe(0x01);

    const decBlob = await crypto.decryptBytes(
      derived.encKeyB64,
      encBlob,
      blobAad(derived.vaultId, clipId, 'full'),
    );
    expect(decBlob).toEqual(rawImage);
  });

  it('renders Onboarding with Create Vault, 10-Char Code auto-formatting, and Recovery Key restore', async () => {
    const onCreate = vi.fn(async () => {});
    const onPair = vi.fn(async () => {});
    const onRestore = vi.fn(async () => {});

    render(
      <OnboardingView
        brandName="xclip.lol"
        tagline="Instant encrypted clipboard between desktop and iPhone"
        onCreateVault={onCreate}
        onPairWithCode={onPair}
        onRestoreRecoveryKey={onRestore}
      />,
    );

    // Create New Vault CTA
    fireEvent.click(screen.getByRole('button', { name: /Create New Vault/i }));
    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));

    // Pair with 10-Char Code auto-formatting
    fireEvent.click(screen.getByRole('button', { name: /Pair with 10-Char Code/i }));
    const codeInput = screen.getByPlaceholderText('XXXX-XXX-XXX');
    fireEvent.change(codeInput, { target: { value: 'abcd123456' } });
    expect(codeInput).toHaveValue('ABCD-123-456');

    fireEvent.click(screen.getByRole('button', { name: /Pair This Browser/i }));
    await waitFor(() => expect(onPair).toHaveBeenCalledWith('ABCD-123-456', {}));

    // Restore from Recovery Key
    fireEvent.click(screen.getByRole('button', { name: /Back/i }));
    fireEvent.click(screen.getByRole('button', { name: /Restore Recovery Key/i }));

    const crypto = getDefaultCryptoAdapter();
    const vaultKey = await generateVaultKey(crypto);
    const recovery = formatRecoveryKey(vaultKey);
    expect(parseRecoveryKey(recovery)).toBe(vaultKey);

    fireEvent.change(screen.getByLabelText(/Recovery Key/i), { target: { value: recovery } });
    fireEvent.click(screen.getByRole('button', { name: /Restore Vault/i }));
    await waitFor(() => expect(onRestore).toHaveBeenCalledWith(recovery, {}));
  });

  it('renders PairModal QR code, live 10-char code with countdown, and Crockford recovery key', async () => {
    const crypto = getDefaultCryptoAdapter();
    const vaultKeyB64 = await generateVaultKey(crypto);
    const onGenerate = vi.fn(async () => ({
      formattedCode: 'K7M9-P4Q-2R8',
      slotId: 'K7M9',
      expiresAt: Date.now() + 120_000,
    }));

    render(
      <PairModal
        open={true}
        serverUrl="https://xclip.lol"
        vaultKeyB64={vaultKeyB64}
        cfAccess={{ clientId: 'cf-id-test.access', clientSecret: 'cf-secret-test' }}
        onSaveCfAccess={vi.fn()}
        onGeneratePairingCode={onGenerate}
        onClose={vi.fn()}
      />,
    );

    // QR Code rendered with exact cvpair://v1 URI including CF Access Service Token
    const qrImg = await screen.findByTestId('pair-qr-image');
    const src = qrImg.getAttribute('src') ?? '';
    const encodedUri = atob(src.replace('data:image/png;base64,', ''));
    const decodedQr = decodeQrPairing(encodedUri);
    expect(decodedQr.serverUrl).toBe('https://xclip.lol');
    expect(decodedQr.vaultKeyB64).toBe(vaultKeyB64);
    expect(decodedQr.cfAccessClientId).toBe('cf-id-test.access');
    expect(decodedQr.cfAccessClientSecret).toBe('cf-secret-test');

    // Switch to 10-Char Code tab and generate live code
    fireEvent.click(screen.getByRole('button', { name: /10-Char Code/i }));
    fireEvent.click(screen.getByRole('button', { name: /Generate 10-Char Pairing Code/i }));

    expect(await screen.findByTestId('pairing-code-display')).toHaveTextContent('K7M9-P4Q-2R8');
    expect(screen.getByText(/Expires in \d+s/i)).toBeInTheDocument();

    // Switch to Recovery Key tab
    fireEvent.click(screen.getByRole('button', { name: /Recovery Key/i }));
    const keyText = screen.getByTestId('recovery-key-text').textContent ?? '';
    expect(parseRecoveryKey(keyText)).toBe(vaultKeyB64);
  });

  it('renders RevokedScreen cleanly on 4001 device revocation', () => {
    const onContinue = vi.fn();
    render(<RevokedScreen onContinueToOnboarding={onContinue} />);
    expect(screen.getByText(/Device Access Revoked/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Pair Again or Create Vault/i }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});
