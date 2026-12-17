import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { BatchToolbar } from '../src/components/BatchToolbar';
import { buildZipArchive, crc32, extensionForMime, sanitizeImageFileName } from '../src/utils/zip';

describe('PKZIP archive builder & BatchToolbar', () => {
  it('computes standard IEEE CRC-32 matching the canonical check value', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('builds a valid STORE PKZIP archive with local headers, central directory, and EOCD', () => {
    const dataA = new TextEncoder().encode('hello xclip');
    const dataB = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const zip = buildZipArchive([
      { name: '01-note.txt', data: dataA, modifiedAt: new Date('2026-12-17T09:30:00Z') },
      { name: '02-screen.png', data: dataB, modifiedAt: new Date('2026-12-17T09:31:00Z') },
    ]);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // First local file header signature
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    // General purpose UTF-8 flag & STORE method 0
    expect(view.getUint16(6, true)).toBe(0x0800);
    expect(view.getUint16(8, true)).toBe(0);
    // CRC-32 & sizes for first file
    expect(view.getUint32(14, true)).toBe(crc32(dataA));
    expect(view.getUint32(18, true)).toBe(dataA.byteLength);
    expect(view.getUint32(22, true)).toBe(dataA.byteLength);

    // End of central directory signature at tail - 22
    const eocdOffset = zip.byteLength - 22;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    expect(view.getUint16(eocdOffset + 8, true)).toBe(2);
    expect(view.getUint16(eocdOffset + 10, true)).toBe(2);

    // Central directory starts with signature 0x02014b50
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    expect(view.getUint32(cdOffset, true)).toBe(0x02014b50);
  });

  it('sanitizes filenames and maps MIME types cleanly', () => {
    expect(extensionForMime('image/jpeg')).toBe('jpg');
    expect(extensionForMime('image/webp')).toBe('webp');
    expect(extensionForMime('image/png')).toBe('png');
    expect(sanitizeImageFileName('My Shot (1).PNG', 0, 'image/png')).toBe('01-My-Shot-1.png');
    expect(sanitizeImageFileName(undefined, 9, 'image/webp')).toBe('10-image.webp');
  });

  it('renders Copy All, Download All, and Selection mode actions', () => {
    const onToggleMode = vi.fn();
    const onSelectAll = vi.fn();
    const onCopyAll = vi.fn();
    const onDownloadAll = vi.fn();
    const onBatchPin = vi.fn();
    const onBatchDelete = vi.fn();

    const { rerender } = render(
      <BatchToolbar
        visibleCount={5}
        copyableTextCount={3}
        readyImageCount={2}
        selectionMode={false}
        selectedCount={0}
        selectedTextCount={0}
        selectedImageCount={0}
        allSelected={false}
        zipBusy={false}
        onToggleSelectionMode={onToggleMode}
        onSelectAll={onSelectAll}
        onClearSelection={vi.fn()}
        onCopyAll={onCopyAll}
        onDownloadAllImages={onDownloadAll}
        onBatchPin={onBatchPin}
        onBatchDelete={onBatchDelete}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Copy All \(3\)/i }));
    expect(onCopyAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Download All \(2\)/i }));
    expect(onDownloadAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /^Select$/i }));
    expect(onToggleMode).toHaveBeenCalledTimes(1);

    rerender(
      <BatchToolbar
        visibleCount={5}
        copyableTextCount={3}
        readyImageCount={2}
        selectionMode={true}
        selectedCount={3}
        selectedTextCount={1}
        selectedImageCount={2}
        allSelected={false}
        zipBusy={false}
        onToggleSelectionMode={onToggleMode}
        onSelectAll={onSelectAll}
        onClearSelection={vi.fn()}
        onCopyAll={onCopyAll}
        onDownloadAllImages={onDownloadAll}
        onBatchPin={onBatchPin}
        onBatchDelete={onBatchDelete}
      />,
    );

    expect(screen.getByText('3 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Select All/i }));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /Download \.zip \(2\)/i }));
    expect(onDownloadAll).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: /^Pin$/i }));
    expect(onBatchPin).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: /^Delete$/i }));
    expect(onBatchDelete).toHaveBeenCalledTimes(1);
  });
});
