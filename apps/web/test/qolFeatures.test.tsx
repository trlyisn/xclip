import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SettingsDrawer } from '../src/components/SettingsDrawer';

describe('QoL Settings: R2 storage bar, clear unpinned, desktop notifications', () => {
  const baseProps = {
    open: true,
    vaultId: 'abcdef1234567890',
    currentDeviceId: 'dev-1',
    serverUrl: 'https://xclip.lol',
    devices: [],
    devicesLoading: false,
    vaultSettings: { defaultTtlMs: 604800000 },
    storageStatus: { usedBytes: 150 * 1024 * 1024, maxBytes: 5 * 1024 * 1024 * 1024, singleTenant: true },
    storageLoading: false,
    unpinnedCount: 4,
    cfAccess: null,
    accentId: 'cobalt' as const,
    auroraEnabled: true,
    imageQuality: 'balanced' as const,
    desktopNotifications: false,
    cacheStats: { clipCount: 6, blobCount: 2, blobBytes: 1024 * 500 },
    canInstallPwa: false,
    onClose: vi.fn(),
    onRefreshDevices: vi.fn(async () => {}),
    onRevokeDevice: vi.fn(async () => {}),
    onRotateVaultKey: vi.fn(async () => {}),
    onSaveCfAccess: vi.fn(),
    onUpdateDefaultTtl: vi.fn(async () => {}),
    onRefreshStorage: vi.fn(async () => {}),
    onClearUnpinned: vi.fn(async () => {}),
    onSetAccent: vi.fn(),
    onToggleAurora: vi.fn(),
    onSetImageQuality: vi.fn(),
    onToggleDesktopNotifications: vi.fn(async () => {}),
    onClearCache: vi.fn(async () => {}),
    onInstallPwa: vi.fn(async () => {}),
    onSignOutAndWipe: vi.fn(async () => {}),
  };

  it('shows live R2 storage card and clears unpinned clips after confirmation', () => {
    render(<SettingsDrawer {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: /About & Data/i }));

    expect(screen.getByTestId('r2-storage-card')).toBeInTheDocument();
    expect(screen.getByText(/150(\.0)? MB \/ 5\.0 GB/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Clear Unpinned \(4\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Clear/i }));
    expect(baseProps.onClearUnpinned).toHaveBeenCalledTimes(1);
  });

  it('renders desktop notifications toggle under Appearance', () => {
    render(<SettingsDrawer {...baseProps} />);
    fireEvent.click(screen.getByRole('button', { name: /Appearance/i }));

    fireEvent.click(screen.getByRole('switch', { name: /Toggle desktop notifications/i }));
    expect(baseProps.onToggleDesktopNotifications).toHaveBeenCalledWith(true);
  });
});
