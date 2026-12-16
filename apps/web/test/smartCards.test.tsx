import { fireEvent, render, screen } from '@testing-library/react';
import { detectSmartContent, type LocalClip } from '@xclip/shared';
import { describe, expect, it, vi } from 'vitest';
import { ClipCard } from '../src/components/ClipCard';

function makeTextClip(id: string, text: string, overrides: Partial<LocalClip> = {}): LocalClip {
  const { smartType, smartMeta } = detectSmartContent(text);
  const now = Date.now();
  return {
    id,
    kind: 'text',
    payload: {
      v: 1,
      kind: 'text',
      text,
      smartType,
      smartMeta,
    },
    encPayload: 'v1.mock.mock',
    sealed: false,
    pinned: false,
    burnAfterCopy: false,
    hasBlob: false,
    blobReady: false,
    blobSize: null,
    thumbSize: null,
    deviceId: 'dev_1',
    createdAt: now,
    updatedAt: now,
    expiresAt: now + 3_600_000,
    ...overrides,
  };
}

function defaultHandlers() {
  return {
    onCopy: vi.fn(),
    onCopyFullText: vi.fn(),
    onConsumeBurn: vi.fn(),
    onTogglePin: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onOpenLightbox: vi.fn(),
    onSelectTag: vi.fn(),
    onFocus: vi.fn(),
  };
}

describe('ClipCard smart renderers', () => {
  it('renders OTP/2FA pill with spaced digits and 1-click Copy Code', () => {
    const clip = makeTextClip('otp-1', 'Your login verification code is 482910. Valid for 5 min.');
    const handlers = defaultHandlers();

    render(
      <ClipCard
        clip={clip}
        index={0}
        focused={true}
        recentlyCopied={false}
        {...handlers}
      />,
    );

    expect(screen.getByText('2FA Code')).toBeInTheDocument();
    expect(screen.getByTestId('otp-code-pill')).toHaveTextContent('482 910');

    fireEvent.click(screen.getByRole('button', { name: /Copy Code/i }));
    expect(handlers.onCopy).toHaveBeenCalledWith(clip);
  });

  it('renders URL card with hostname pill and external Open link', () => {
    const clip = makeTextClip('url-1', 'https://github.com/cloudflare/workers-sdk');
    const handlers = defaultHandlers();

    render(
      <ClipCard
        clip={clip}
        index={1}
        focused={false}
        recentlyCopied={false}
        {...handlers}
      />,
    );

    expect(screen.getByText('github.com')).toBeInTheDocument();
    const openLink = screen.getByRole('link', { name: /Open/i });
    expect(openLink).toHaveAttribute('href', 'https://github.com/cloudflare/workers-sdk');
    expect(openLink).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('renders Color card with live swatch square and hex value', () => {
    const clip = makeTextClip('color-1', '#4f9dff');
    const handlers = defaultHandlers();

    render(
      <ClipCard
        clip={clip}
        index={2}
        focused={false}
        recentlyCopied={false}
        {...handlers}
      />,
    );

    const swatch = screen.getByTestId('color-swatch');
    expect(swatch).toHaveStyle({ backgroundColor: '#4F9DFF' });
    expect(screen.getByText('#4F9DFF')).toBeInTheDocument();
  });

  it('renders Code card with language badge, syntax tokens, and expand toggle', () => {
    const longCode = [
      'export interface ClipItem {',
      '  id: string;',
      '  text: string;',
      '  pinned: boolean;',
      '  createdAt: number;',
      '  updatedAt: number;',
      '  expiresAt: number | null;',
      '  tags: string[];',
      '}',
    ].join('\n');
    const clip = makeTextClip('code-1', longCode);
    const handlers = defaultHandlers();

    const { container } = render(
      <ClipCard
        clip={clip}
        index={3}
        focused={false}
        recentlyCopied={false}
        {...handlers}
      />,
    );

    expect(screen.getByText('TypeScript')).toBeInTheDocument();
    expect(container.querySelector('.tok-keyword')).not.toBeNull();
    expect(screen.getByRole('button', { name: /Show all 9 lines/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Show all 9 lines/i }));
    expect(screen.getByRole('button', { name: /Show less/i })).toBeInTheDocument();
  });

  it('renders Sealed Burn-after-paste card with Copy & Burn and hides edit/pin', () => {
    const clip = makeTextClip('burn-1', '', {
      payload: null,
      encPayload: null,
      sealed: true,
      burnAfterCopy: true,
    });
    const handlers = defaultHandlers();

    render(
      <ClipCard
        clip={clip}
        index={0}
        focused={true}
        recentlyCopied={false}
        {...handlers}
      />,
    );

    expect(screen.getByText(/Sealed · Burn after paste/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Edit clip/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Pin clip/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy & Burn/i }));
    expect(handlers.onConsumeBurn).toHaveBeenCalledWith(clip);
  });

  it('renders Image card with thumbnail preview, metadata, and Copy Image action', () => {
    const now = Date.now();
    const imgClip: LocalClip = {
      id: 'img-1',
      kind: 'image',
      payload: {
        v: 1,
        kind: 'image',
        image: {
          mimeType: 'image/png',
          width: 1920,
          height: 1080,
          byteSize: 245_760,
          fileName: 'screenshot.png',
        },
      },
      encPayload: 'v1.img.enc',
      sealed: false,
      pinned: false,
      burnAfterCopy: false,
      hasBlob: true,
      blobReady: true,
      blobSize: 245_760,
      thumbSize: 18_400,
      deviceId: 'dev_1',
      createdAt: now,
      updatedAt: now,
      expiresAt: now + 3_600_000,
    };
    const handlers = defaultHandlers();

    render(
      <ClipCard
        clip={imgClip}
        index={0}
        focused={false}
        recentlyCopied={false}
        thumbUrl="blob:thumb-preview"
        {...handlers}
      />,
    );

    expect(screen.getByText(/1920 × 1080/)).toBeInTheDocument();
    expect(screen.getByText(/240 KB/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Copy Image/i }));
    expect(handlers.onCopy).toHaveBeenCalledWith(imgClip);

    fireEvent.click(screen.getByRole('button', { name: /^Fullscreen$/i }));
    expect(handlers.onOpenLightbox).toHaveBeenCalledWith(imgClip);
  });
});
