import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  detectSmartContent,
  generateVaultKey,
  getDefaultCryptoAdapter,
  type LocalClip,
  type WireClip,
  type XclipApiClient,
} from '@xclip/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { idbPutBlob, idbWipeAll } from '../src/services/idb';
import {
  setStoreApiClient,
  useAppStore,
  type StoredVaultCredentials,
} from '../src/store/useAppStore';

async function seedReadyWorkspace(clips: LocalClip[] = []) {
  const crypto = getDefaultCryptoAdapter();
  const vaultKeyB64 = await generateVaultKey(crypto);
  const derived = await crypto.deriveVaultKeys(vaultKeyB64);

  const creds: StoredVaultCredentials = {
    vaultKeyB64,
    vaultId: derived.vaultId,
    authSecret: derived.authSecret,
    encKeyB64: derived.encKeyB64,
    dedupKeyB64: derived.dedupKeyB64,
    deviceId: 'dev_desktop',
    deviceToken: 'tok_desktop',
    deviceName: 'Windows · Edge',
    serverUrl: 'https://xclip.lol',
  };

  const callOrder: string[] = [];
  const createClipMock = vi.fn(async (body: { id?: string; kind: 'text' | 'image'; encPayload: string; hasBlob?: boolean; pinned?: boolean; burnAfterCopy?: boolean }) => {
    callOrder.push(`createClip:${body.kind}`);
    const now = Date.now();
    const wire: WireClip = {
      id: body.id ?? 'srv_id',
      kind: body.kind,
      encPayload: body.burnAfterCopy ? null : body.encPayload,
      sealed: Boolean(body.burnAfterCopy),
      pinned: Boolean(body.pinned),
      burnAfterCopy: Boolean(body.burnAfterCopy),
      hasBlob: Boolean(body.hasBlob),
      blobReady: false,
      blobSize: null,
      thumbSize: null,
      deviceId: creds.deviceId,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + 3_600_000,
    };
    return { clip: wire, deduplicated: false };
  });

  const uploadBlobMock = vi.fn(async (clipId: string, variant: 'thumb' | 'full', bytes: Uint8Array) => {
    callOrder.push(`uploadBlob:${variant}`);
    return {
      ok: true as const,
      clipId,
      variant,
      size: bytes.byteLength,
      blobReady: variant === 'full',
    };
  });

  const patchClipMock = vi.fn(async (clipId: string, body: { pinned?: boolean; encPayload?: string }) => {
    const existing = useAppStore.getState().clips.find((c) => c.id === clipId);
    const now = Date.now();
    return {
      clip: {
        id: clipId,
        kind: existing?.kind ?? 'text',
        encPayload: body.encPayload ?? existing?.encPayload ?? null,
        pinned: body.pinned ?? existing?.pinned ?? false,
        burnAfterCopy: false,
        hasBlob: Boolean(existing?.hasBlob),
        blobReady: Boolean(existing?.blobReady),
        blobSize: existing?.blobSize ?? null,
        thumbSize: existing?.thumbSize ?? null,
        deviceId: creds.deviceId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        expiresAt: body.pinned ? null : now + 3_600_000,
      } satisfies WireClip,
    };
  });

  const deleteClipMock = vi.fn(async (id: string) => ({
    deleted: true as const,
    id,
    deletedAt: Date.now(),
  }));

  const mockApi = {
    createClip: createClipMock,
    uploadBlob: uploadBlobMock,
    patchClip: patchClipMock,
    deleteClip: deleteClipMock,
    listClips: vi.fn(async () => ({
      clips: [],
      tombstones: [],
      serverTime: Date.now(),
      settings: { defaultTtlMs: 7 * 24 * 60 * 60 * 1000 },
    })),
    listDevices: vi.fn(async () => ({ devices: [] })),
    createWsTicket: vi.fn(async () => ({ ticket: 't', expiresAt: Date.now() + 60_000 })),
  } as unknown as XclipApiClient;

  setStoreApiClient(mockApi);

  // Prevent bootstrap from overwriting seeded ready state
  useAppStore.setState({
    status: 'ready',
    credentials: creds,
    clips,
    devices: [
      {
        id: 'dev_desktop',
        name: 'Windows · Edge',
        platform: 'windows',
        createdAt: Date.now(),
        lastSeenAt: Date.now(),
      },
    ],
    activeTab: 'stream',
    selectedTag: null,
    searchQuery: '',
    focusedIndex: 0,
    auroraEnabled: true,
    lightboxClipId: null,
    pairModalOpen: false,
    settingsOpen: false,
    shortcutsOpen: false,
    editorInitial: null,
    toasts: [],
    bootstrap: vi.fn(async () => {}),
  });

  return { creds, callOrder, createClipMock, uploadBlobMock, patchClipMock, deleteClipMock };
}

function makeClip(id: string, text: string, updatedAt: number): LocalClip {
  const { smartType, smartMeta } = detectSmartContent(text);
  return {
    id,
    kind: 'text',
    payload: { v: 1, kind: 'text', text, smartType, smartMeta },
    encPayload: 'v1.mock.mock',
    sealed: false,
    pinned: false,
    burnAfterCopy: false,
    hasBlob: false,
    blobReady: false,
    blobSize: null,
    thumbSize: null,
    deviceId: 'dev_desktop',
    createdAt: updatedAt,
    updatedAt,
    expiresAt: updatedAt + 3_600_000,
  };
}

describe('Keyboard shortcuts, global paste, and Windows image clipboard copy', () => {
  const writeTextMock = vi.fn(async (_text?: string) => {});
  const writeMock = vi.fn(async (_items?: unknown[]) => {});

  beforeEach(async () => {
    vi.clearAllMocks();
    await idbWipeAll();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: writeTextMock,
        write: writeMock,
      },
    });
  });

  it('captures global Ctrl+V text paste anywhere outside inputs', async () => {
    const { createClipMock } = await seedReadyWorkspace([]);
    render(<App />);

    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [],
        files: [],
        getData: (type: string) => (type === 'text/plain' ? 'Hello from Windows Ctrl+V' : ''),
      },
    });

    await act(async () => {
      window.dispatchEvent(pasteEvent);
    });

    await waitFor(() => {
      expect(createClipMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('Hello from Windows Ctrl+V')).toBeInTheDocument();
  });

  it('ignores global paste when focus is inside the search input', async () => {
    const { createClipMock } = await seedReadyWorkspace([]);
    render(<App />);

    const searchInput = screen.getByRole('searchbox', { name: /Search clips/i });
    searchInput.focus();

    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [],
        files: [],
        getData: () => 'should-not-capture',
      },
    });

    await act(async () => {
      searchInput.dispatchEvent(pasteEvent);
    });

    expect(createClipMock).not.toHaveBeenCalled();
  });

  it('captures pasted image by creating clip metadata FIRST, then uploading thumb and full blobs', async () => {
    const { callOrder, createClipMock, uploadBlobMock } = await seedReadyWorkspace([]);
    render(<App />);

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);
    const imageFile = new File([pngBytes], 'capture.png', { type: 'image/png' });

    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => imageFile,
          },
        ],
        files: [imageFile],
        getData: () => '',
      },
    });

    await act(async () => {
      window.dispatchEvent(pasteEvent);
    });

    await waitFor(() => {
      const errToasts = useAppStore.getState().toasts.filter((t) => t.tone === 'error');
      expect(errToasts).toEqual([]);
      expect(uploadBlobMock).toHaveBeenCalledTimes(2);
    });

    expect(createClipMock).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(['createClip:image', 'uploadBlob:thumb', 'uploadBlob:full']);
  });

  it('supports 1-9 instant copy (extracting OTP code), arrow navigation, P pin, E edit, N compose, ? help, and Delete + Undo', async () => {
    const now = Date.now();
    const clip1 = makeClip('c1', 'Your verification code is 914728', now + 200);
    const clip2 = makeClip('c2', 'Second regular note', now + 100);
    const { patchClipMock, deleteClipMock } = await seedReadyWorkspace([clip1, clip2]);

    render(<App />);

    // Press "1" -> copies extracted 6-digit OTP code "914728"
    fireEvent.keyDown(window, { key: '1' });
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('914728');
    });

    // ArrowDown -> moves focus to second card
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByTestId('clip-card-c2')).toHaveAttribute('data-focused', 'true');

    // Enter -> copies second clip
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledWith('Second regular note');
    });

    // P -> pins second clip
    fireEvent.keyDown(window, { key: 'p' });
    await waitFor(() => {
      expect(patchClipMock).toHaveBeenCalledWith('c2', { pinned: true });
    });

    // E -> opens Edit Clip modal, Esc closes it
    fireEvent.keyDown(window, { key: 'e' });
    expect(screen.getByRole('dialog', { name: /Edit Clip/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Edit Clip/i })).not.toBeInTheDocument();

    // N -> opens Compose modal, Esc closes it
    fireEvent.keyDown(window, { key: 'n' });
    expect(screen.getByRole('dialog', { name: /New Encrypted Note/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /New Encrypted Note/i })).not.toBeInTheDocument();

    // ? -> opens Shortcuts cheat sheet, Esc closes it
    fireEvent.keyDown(window, { key: '?' });
    expect(screen.getByRole('dialog', { name: /Keyboard Shortcuts/i })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    // / -> focuses search bar
    fireEvent.keyDown(window, { key: '/' });
    const searchInput = screen.getByRole('searchbox', { name: /Search clips/i });
    expect(document.activeElement).toBe(searchInput);
    searchInput.blur();

    // Delete -> removes focused clip & shows Undo toast; clicking Undo restores immediately without calling API delete
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(screen.queryByTestId('clip-card-c2')).not.toBeInTheDocument();
    const undoBtn = screen.getByRole('button', { name: /Undo/i });
    fireEvent.click(undoBtn);
    expect(screen.getByTestId('clip-card-c2')).toBeInTheDocument();
    expect(deleteClipMock).not.toHaveBeenCalled();
  });

  it('invokes navigator.clipboard.write synchronously with ClipboardItem(image/png Promise) and disables Aurora in fullscreen lightbox', async () => {
    const now = Date.now();
    const imgClip: LocalClip = {
      id: 'img-sync-1',
      kind: 'image',
      payload: {
        v: 1,
        kind: 'image',
        image: {
          mimeType: 'image/png',
          width: 800,
          height: 600,
          byteSize: 128,
          fileName: 'diagram.png',
        },
      },
      encPayload: 'v1.enc.enc',
      sealed: false,
      pinned: false,
      burnAfterCopy: false,
      hasBlob: true,
      blobReady: true,
      blobSize: 128,
      thumbSize: 64,
      deviceId: 'dev_desktop',
      createdAt: now,
      updatedAt: now,
      expiresAt: null,
    };

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    await idbPutBlob('img-sync-1', 'full', 'image/png', pngBytes);
    await idbPutBlob('img-sync-1', 'thumb', 'image/jpeg', pngBytes);

    await seedReadyWorkspace([imgClip]);
    render(<App />);

    // Aurora is active on normal workspace
    expect(screen.getByTestId('aurora-canvas')).toBeInTheDocument();

    // Click Copy Image -> navigator.clipboard.write MUST be called synchronously (before awaiting)
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Copy Image/i }));
    });
    expect(writeMock).toHaveBeenCalledTimes(1);
    const items = writeMock.mock.calls[0]?.[0] as Array<{ types: readonly string[] }>;
    expect(items[0]?.types).toContain('image/png');

    // Open Fullscreen lightbox -> Aurora must be disabled!
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Fullscreen$/i }));
    });
    expect(screen.getByTestId('image-lightbox')).toBeInTheDocument();
    expect(screen.queryByTestId('aurora-canvas')).not.toBeInTheDocument();

    // Escape closes lightbox and restores Aurora
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByTestId('image-lightbox')).not.toBeInTheDocument();
    expect(screen.getByTestId('aurora-canvas')).toBeInTheDocument();
  });
});
