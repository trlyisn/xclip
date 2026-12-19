import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BRAND } from '@xclip/shared';
import { ClipboardPaste, Loader2, QrCode, Search, Sparkles, X } from 'lucide-react';
import { AuroraCanvas } from './components/AuroraCanvas';
import { BatchToolbar } from './components/BatchToolbar';
import { ClipCard } from './components/ClipCard';
import { ClipEditorModal } from './components/ClipEditorModal';
import { DropOverlay } from './components/DropOverlay';
import { ImageLightbox } from './components/ImageLightbox';
import { OnboardingView } from './components/OnboardingView';
import { PairModal } from './components/PairModal';
import { QuickCaptureBar } from './components/QuickCaptureBar';
import { RevokedScreen } from './components/RevokedScreen';
import { SettingsDrawer } from './components/SettingsDrawer';
import { ShortcutsModal } from './components/ShortcutsModal';
import { TagBar } from './components/TagBar';
import { ToastStack } from './components/ToastStack';
import { TopBar } from './components/TopBar';
import {
  extractTagCounts,
  filterVisibleClips,
  useAppStore,
} from './store/useAppStore';
import { isEditableElement } from './utils/clipboard';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export const App: React.FC = () => {
  const status = useAppStore((s) => s.status);
  const credentials = useAppStore((s) => s.credentials);
  const cfAccess = useAppStore((s) => s.cfAccess);
  const clips = useAppStore((s) => s.clips);
  const devices = useAppStore((s) => s.devices);
  const devicesLoading = useAppStore((s) => s.devicesLoading);
  const vaultSettings = useAppStore((s) => s.vaultSettings);
  const storageStatus = useAppStore((s) => s.storageStatus);
  const storageLoading = useAppStore((s) => s.storageLoading);
  const connectionStatus = useAppStore((s) => s.connectionStatus);
  const queuedCount = useAppStore((s) => s.queuedCount);
  const unreadCount = useAppStore((s) => s.unreadCount);
  const accentId = useAppStore((s) => s.accentId);
  const auroraEnabled = useAppStore((s) => s.auroraEnabled);
  const imageQuality = useAppStore((s) => s.imageQuality);
  const desktopNotifications = useAppStore((s) => s.desktopNotifications);
  const cacheStats = useAppStore((s) => s.cacheStats);

  const activeTab = useAppStore((s) => s.activeTab);
  const selectedTag = useAppStore((s) => s.selectedTag);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const focusedIndex = useAppStore((s) => s.focusedIndex);
  const recentlyCopiedId = useAppStore((s) => s.recentlyCopiedId);
  const thumbUrls = useAppStore((s) => s.thumbUrls);
  const fullImageUrls = useAppStore((s) => s.fullImageUrls);
  const lightboxClipId = useAppStore((s) => s.lightboxClipId);
  const lightboxLoading = useAppStore((s) => s.lightboxLoading);
  const pairModalOpen = useAppStore((s) => s.pairModalOpen);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const shortcutsOpen = useAppStore((s) => s.shortcutsOpen);
  const editorInitial = useAppStore((s) => s.editorInitial);
  const pairBannerDismissed = useAppStore((s) => s.pairBannerDismissed);
  const toasts = useAppStore((s) => s.toasts);
  const installPromptEvent = useAppStore((s) => s.installPromptEvent);

  const bootstrap = useAppStore((s) => s.bootstrap);
  const createNewVault = useAppStore((s) => s.createNewVault);
  const pairWithCode = useAppStore((s) => s.pairWithCode);
  const restoreFromRecoveryKey = useAppStore((s) => s.restoreFromRecoveryKey);
  const saveCfAccess = useAppStore((s) => s.saveCfAccess);
  const flushOfflineQueue = useAppStore((s) => s.flushOfflineQueue);
  const syncClips = useAppStore((s) => s.syncClips);
  const captureText = useAppStore((s) => s.captureText);
  const captureImage = useAppStore((s) => s.captureImage);
  const updateClip = useAppStore((s) => s.updateClip);
  const togglePin = useAppStore((s) => s.togglePin);
  const deleteClip = useAppStore((s) => s.deleteClip);
  const undoDelete = useAppStore((s) => s.undoDelete);
  const consumeBurnClip = useAppStore((s) => s.consumeBurnClip);
  const copyClip = useAppStore((s) => s.copyClip);
  const copyFullClipText = useAppStore((s) => s.copyFullClipText);
  const copyAllTextClips = useAppStore((s) => s.copyAllTextClips);
  const downloadClipImage = useAppStore((s) => s.downloadClipImage);
  const downloadImagesZip = useAppStore((s) => s.downloadImagesZip);
  const batchTogglePin = useAppStore((s) => s.batchTogglePin);
  const batchDeleteClips = useAppStore((s) => s.batchDeleteClips);
  const ensureThumbUrl = useAppStore((s) => s.ensureThumbUrl);
  const openLightbox = useAppStore((s) => s.openLightbox);
  const closeLightbox = useAppStore((s) => s.closeLightbox);
  const generatePairingCode = useAppStore((s) => s.generatePairingCode);
  const loadDevices = useAppStore((s) => s.loadDevices);
  const revokeDevice = useAppStore((s) => s.revokeDevice);
  const rotateVaultKey = useAppStore((s) => s.rotateVaultKey);
  const updateDefaultTtl = useAppStore((s) => s.updateDefaultTtl);
  const loadStorageStatus = useAppStore((s) => s.loadStorageStatus);
  const clearUnpinnedClips = useAppStore((s) => s.clearUnpinnedClips);
  const clearUnread = useAppStore((s) => s.clearUnread);
  const setAccent = useAppStore((s) => s.setAccent);
  const toggleAurora = useAppStore((s) => s.toggleAurora);
  const setImageQuality = useAppStore((s) => s.setImageQuality);
  const setDesktopNotifications = useAppStore((s) => s.setDesktopNotifications);
  const clearLocalCache = useAppStore((s) => s.clearLocalCache);
  const signOutAndWipe = useAppStore((s) => s.signOutAndWipe);
  const acknowledgeRevoked = useAppStore((s) => s.acknowledgeRevoked);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const setSelectedTag = useAppStore((s) => s.setSelectedTag);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const setFocusedIndex = useAppStore((s) => s.setFocusedIndex);
  const setPairModalOpen = useAppStore((s) => s.setPairModalOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);
  const setShortcutsOpen = useAppStore((s) => s.setShortcutsOpen);
  const setEditorInitial = useAppStore((s) => s.setEditorInitial);
  const dismissPairBanner = useAppStore((s) => s.dismissPairBanner);
  const dismissToast = useAppStore((s) => s.dismissToast);
  const setInstallPromptEvent = useAppStore((s) => s.setInstallPromptEvent);
  const triggerInstallPwa = useAppStore((s) => s.triggerInstallPwa);
  const pushToast = useAppStore((s) => s.pushToast);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const lastSelectedIdxRef = useRef<number | null>(null);
  const [draggingImage, setDraggingImage] = useState(false);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [zipBusy, setZipBusy] = useState(false);
  const [zipProgress, setZipProgress] = useState<string | null>(null);

  const visibleClips = useMemo(
    () => filterVisibleClips(clips, activeTab, selectedTag, searchQuery),
    [clips, activeTab, selectedTag, searchQuery],
  );

  const selectedClips = useMemo(
    () => visibleClips.filter((c) => selectedIds.has(c.id)),
    [visibleClips, selectedIds],
  );

  const copyableTextCount = useMemo(
    () =>
      visibleClips.filter(
        (c) => c.kind === 'text' && !c.burnAfterCopy && !c.sealed && Boolean(c.payload?.text),
      ).length,
    [visibleClips],
  );

  const readyImageCount = useMemo(
    () => visibleClips.filter((c) => c.kind === 'image' && c.blobReady).length,
    [visibleClips],
  );

  const selectedTextCount = useMemo(
    () =>
      selectedClips.filter(
        (c) => c.kind === 'text' && !c.burnAfterCopy && !c.sealed && Boolean(c.payload?.text),
      ).length,
    [selectedClips],
  );

  const selectedImageCount = useMemo(
    () => selectedClips.filter((c) => c.kind === 'image' && c.blobReady).length,
    [selectedClips],
  );

  const allVisibleSelected =
    visibleClips.length > 0 && visibleClips.every((c) => selectedIds.has(c.id));

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedIds(new Set());
    lastSelectedIdxRef.current = null;
  };

  const handleToggleSelectClip = (clip: (typeof visibleClips)[number], shiftKey: boolean) => {
    const clickedIdx = visibleClips.findIndex((c) => c.id === clip.id);
    if (clickedIdx === -1) return;

    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdxRef.current !== null) {
        const start = Math.min(lastSelectedIdxRef.current, clickedIdx);
        const end = Math.max(lastSelectedIdxRef.current, clickedIdx);
        for (let i = start; i <= end; i++) {
          const item = visibleClips[i];
          if (item) next.add(item.id);
        }
      } else if (next.has(clip.id)) {
        next.delete(clip.id);
      } else {
        next.add(clip.id);
      }
      return next;
    });
    lastSelectedIdxRef.current = clickedIdx;
  };

  const handleBatchDownloadZip = async (targetClips: typeof visibleClips) => {
    if (zipBusy) return;
    setZipBusy(true);
    setZipProgress('Preparing…');
    try {
      await downloadImagesZip(targetClips, (label) => setZipProgress(label));
    } finally {
      setZipBusy(false);
      setZipProgress(null);
    }
  };

  const tagCounts = useMemo(() => extractTagCounts(clips), [clips]);

  const tabCounts = useMemo(
    () => ({
      stream: clips.length,
      pinned: clips.filter((c) => c.pinned).length,
      images: clips.filter((c) => c.kind === 'image').length,
    }),
    [clips],
  );
  const unpinnedCount = tabCounts.stream - tabCounts.pinned;

  const lightboxClip = useMemo(
    () => (lightboxClipId ? clips.find((c) => c.id === lightboxClipId) ?? null : null),
    [clips, lightboxClipId],
  );

  const hasOpenModal =
    Boolean(lightboxClip) ||
    pairModalOpen ||
    settingsOpen ||
    shortcutsOpen ||
    Boolean(editorInitial);

  // Boot vault + listen for browser online & PWA install prompt events
  useEffect(() => {
    void bootstrap();

    const onOnline = () => {
      void flushOfflineQueue().then(() => syncClips(false));
    };
    const onInstallPrompt = (e: BeforeInstallPromptEvent) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
    };
  }, [bootstrap, flushOfflineQueue, syncClips, setInstallPromptEvent]);

  // Unread tab title badge + clear unread on focus/visibility return
  useEffect(() => {
    document.title =
      unreadCount > 0
        ? `(${unreadCount}) ${BRAND.displayName} — ${BRAND.domain}`
        : `${BRAND.displayName} — ${BRAND.domain}`;
  }, [unreadCount]);

  useEffect(() => {
    const onFocusOrVisible = () => {
      if (!document.hidden) clearUnread();
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [clearUnread]);

  // Global Ctrl+V Paste Capture (works anywhere outside inputs/textareas/contentEditable)
  useEffect(() => {
    if (status !== 'ready') return;

    const handlePaste = (e: ClipboardEvent) => {
      if (hasOpenModal) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return;

      const dt = e.clipboardData;
      if (!dt) return;

      // Prefer clipboard image file when present
      const items = Array.from(dt.items ?? []);
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void captureImage(file, file.name || undefined);
            return;
          }
        }
      }

      const files = Array.from(dt.files ?? []);
      const imgFile = files.find((f) => f.type.startsWith('image/'));
      if (imgFile) {
        e.preventDefault();
        void captureImage(imgFile, imgFile.name || undefined);
        return;
      }

      const text = dt.getData('text/plain');
      if (text && text.trim()) {
        e.preventDefault();
        void captureText(text);
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [status, hasOpenModal, captureImage, captureText]);

  // Window-wide Drag & Drop for PNG/JPEG/WebP images
  useEffect(() => {
    if (status !== 'ready') return;

    const hasFileDrag = (e: DragEvent): boolean => {
      const types = Array.from(e.dataTransfer?.types ?? []);
      return types.includes('Files');
    };

    const onDragEnter = (e: DragEvent) => {
      if (!hasFileDrag(e)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setDraggingImage(true);
    };

    const onDragOver = (e: DragEvent) => {
      if (!hasFileDrag(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };

    const onDragLeave = (e: DragEvent) => {
      if (!hasFileDrag(e)) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0) {
        setDraggingImage(false);
      }
    };

    const onDrop = (e: DragEvent) => {
      if (!hasFileDrag(e)) return;
      e.preventDefault();
      dragDepthRef.current = 0;
      setDraggingImage(false);

      const files = Array.from(e.dataTransfer?.files ?? []);
      const imageFile = files.find((f) => ALLOWED_IMAGE_MIMES.has(f.type));
      if (imageFile) {
        void captureImage(imageFile, imageFile.name);
      } else if (files.length > 0) {
        pushToast('Only PNG, JPEG, and WebP images are supported', 'warning');
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [status, captureImage, pushToast]);

  // Keyboard-First Desktop Navigation Engine
  useEffect(() => {
    if (status !== 'ready') return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key;
      const editing = isEditableElement(e.target);

      // Ctrl+K / Cmd+K focuses search from anywhere (when no modal is blocking)
      if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'k') {
        if (!hasOpenModal) {
          e.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
        return;
      }

      // Escape closes overlays or clears search
      if (key === 'Escape') {
        if (lightboxClip) {
          e.preventDefault();
          closeLightbox();
          return;
        }
        if (editorInitial) {
          e.preventDefault();
          setEditorInitial(null);
          return;
        }
        if (pairModalOpen) {
          e.preventDefault();
          setPairModalOpen(false);
          return;
        }
        if (settingsOpen) {
          e.preventDefault();
          setSettingsOpen(false);
          return;
        }
        if (shortcutsOpen) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (selectionMode) {
          e.preventDefault();
          setSelectionMode(false);
          setSelectedIds(new Set());
          lastSelectedIdxRef.current = null;
          return;
        }
        if (searchQuery || selectedTag) {
          e.preventDefault();
          setSearchQuery('');
          setSelectedTag(null);
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          return;
        }
        return;
      }

      // Do not trigger single-key shortcuts while typing or inside modals
      if (editing || hasOpenModal || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      if (key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (key === '?') {
        e.preventDefault();
        setShortcutsOpen(true);
        return;
      }

      if (key.toLowerCase() === 'n') {
        e.preventDefault();
        setEditorInitial({ mode: 'create' });
        return;
      }

      // 1-9 instant copy Nth visible clip (or extracted OTP code!)
      if (/^[1-9]$/.test(key)) {
        const idx = Number(key) - 1;
        const targetClip = visibleClips[idx];
        if (targetClip) {
          e.preventDefault();
          setFocusedIndex(idx);
          copyClip(targetClip);
        }
        return;
      }

      if (visibleClips.length === 0) return;

      const safeIdx = Math.min(Math.max(0, focusedIndex), visibleClips.length - 1);
      const selectedClip = visibleClips[safeIdx];

      if (key === 'ArrowDown') {
        e.preventDefault();
        setFocusedIndex(Math.min(visibleClips.length - 1, safeIdx + 1));
        return;
      }

      if (key === 'ArrowUp') {
        e.preventDefault();
        setFocusedIndex(Math.max(0, safeIdx - 1));
        return;
      }

      if (key === 'Enter' && selectedClip) {
        e.preventDefault();
        copyClip(selectedClip);
        return;
      }

      if (key.toLowerCase() === 'p' && selectedClip) {
        e.preventDefault();
        void togglePin(selectedClip);
        return;
      }

      if (key.toLowerCase() === 'e' && selectedClip && !selectedClip.sealed && !selectedClip.burnAfterCopy) {
        e.preventDefault();
        setEditorInitial({
          mode: 'edit',
          clipId: selectedClip.id,
          kind: selectedClip.kind,
          text: selectedClip.payload?.text ?? '',
          title: selectedClip.payload?.title ?? '',
          tags: selectedClip.payload?.tags ?? [],
          pinned: selectedClip.pinned,
        });
        return;
      }

      if ((key === 'Delete' || key === 'Backspace') && selectedClip) {
        e.preventDefault();
        deleteClip(selectedClip);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    status,
    hasOpenModal,
    lightboxClip,
    editorInitial,
    pairModalOpen,
    settingsOpen,
    shortcutsOpen,
    selectionMode,
    searchQuery,
    selectedTag,
    visibleClips,
    focusedIndex,
    closeLightbox,
    setEditorInitial,
    setPairModalOpen,
    setSettingsOpen,
    setShortcutsOpen,
    setSearchQuery,
    setSelectedTag,
    setFocusedIndex,
    copyClip,
    togglePin,
    deleteClip,
  ]);

  // Clamp focused index cleanly when filtered list shrinks
  const clampedFocusIdx =
    visibleClips.length === 0 ? 0 : Math.min(focusedIndex, visibleClips.length - 1);

  return (
    <div className="relative min-h-screen bg-black text-[#f4f6fb]">
      {/* Ambient Aurora (strictly disabled on fullscreen image lightbox!) */}
      <AuroraCanvas enabled={auroraEnabled} suppressed={Boolean(lightboxClip)} />

      {status === 'booting' && (
        <div className="relative z-10 flex min-h-screen items-center justify-center">
          <Loader2 className="h-6 w-6 animate-spin" style={{ color: 'var(--accent-primary)' }} />
        </div>
      )}

      {status === 'onboarding' && (
        <OnboardingView
          brandName={BRAND.displayName}
          domain={BRAND.domain}
          tagline={BRAND.tagline}
          initialCfAccess={cfAccess}
          onCreateVault={createNewVault}
          onPairWithCode={pairWithCode}
          onRestoreRecoveryKey={restoreFromRecoveryKey}
        />
      )}

      {status === 'revoked' && (
        <RevokedScreen onContinueToOnboarding={acknowledgeRevoked} />
      )}

      {status === 'ready' && credentials && (
        <div className="relative z-10 flex min-h-screen flex-col px-3 pb-20 sm:px-6">
          <TopBar
            brandName={BRAND.displayName}
            connectionStatus={connectionStatus}
            queuedCount={queuedCount}
            deviceCount={devices.length}
            activeTab={activeTab}
            counts={tabCounts}
            searchQuery={searchQuery}
            searchInputRef={searchInputRef}
            onSearchChange={setSearchQuery}
            onSelectTab={(tab) => {
              setActiveTab(tab);
              exitSelectionMode();
            }}
            onOpenPair={() => setPairModalOpen(true)}
            onOpenCompose={() => setEditorInitial({ mode: 'create' })}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenShortcuts={() => setShortcutsOpen(true)}
          />

          <main className="mx-auto mt-3 flex w-full max-w-4xl flex-1 flex-col gap-3.5">
            {/* 1-Click Pair iPhone Banner when only 1 device is registered */}
            {devices.length <= 1 && !pairBannerDismissed && (
              <div
                data-testid="pair-iphone-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3"
                style={{
                  background: 'var(--accent-surface)',
                  borderColor: 'var(--accent-border)',
                }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-black/35"
                    style={{ color: 'var(--accent-text)' }}
                  >
                    <QrCode className="h-4 w-4" />
                  </div>
                  <div className="text-xs">
                    <span className="font-semibold text-white">Pair your iPhone in 3 seconds</span>
                    <span className="ml-1.5 text-zinc-300">
                      Scan a live QR code or use a 10-character one-time code.
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPairModalOpen(true)}
                    className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    Show Pair QR
                  </button>
                  <button
                    type="button"
                    onClick={dismissPairBanner}
                    aria-label="Dismiss pair banner"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Quick Capture Bar */}
            <QuickCaptureBar
              onSendText={async (text, opts) => {
                await captureText(text, opts);
              }}
              onUploadImage={async (file) => {
                await captureImage(file, file.name);
              }}
            />

            {/* Optional #Tag Filter Pills */}
            <TagBar
              tags={tagCounts}
              selectedTag={selectedTag}
              onSelectTag={setSelectedTag}
            />

            {/* Batch Copy All / Download All (.zip) / Multi-Select Toolbar */}
            <BatchToolbar
              visibleCount={visibleClips.length}
              copyableTextCount={copyableTextCount}
              readyImageCount={readyImageCount}
              selectionMode={selectionMode}
              selectedCount={selectedClips.length}
              selectedTextCount={selectedTextCount}
              selectedImageCount={selectedImageCount}
              allSelected={allVisibleSelected}
              zipBusy={zipBusy}
              zipProgress={zipProgress}
              onToggleSelectionMode={() => {
                if (selectionMode) {
                  exitSelectionMode();
                } else {
                  setSelectionMode(true);
                }
              }}
              onSelectAll={() => setSelectedIds(new Set(visibleClips.map((c) => c.id)))}
              onClearSelection={() => {
                setSelectedIds(new Set());
                lastSelectedIdxRef.current = null;
              }}
              onCopyAll={() => void copyAllTextClips(selectionMode ? selectedClips : visibleClips)}
              onDownloadAllImages={() =>
                void handleBatchDownloadZip(selectionMode ? selectedClips : visibleClips)
              }
              onBatchPin={() => {
                void batchTogglePin(selectedClips).then(() => exitSelectionMode());
              }}
              onBatchDelete={() => {
                batchDeleteClips(selectedClips);
                exitSelectionMode();
              }}
            />

            {/* Clip Feed */}
            {visibleClips.length === 0 ? (
              <div className="mt-8 flex flex-col items-center justify-center rounded-3xl border border-white/[0.08] bg-white/[0.02] px-6 py-16 text-center">
                <div
                  className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border"
                  style={{
                    background: 'var(--accent-surface)',
                    borderColor: 'var(--accent-border)',
                    color: 'var(--accent-text)',
                  }}
                >
                  {searchQuery || selectedTag ? (
                    <Search className="h-5 w-5" />
                  ) : (
                    <ClipboardPaste className="h-5 w-5" />
                  )}
                </div>
                <h2 className="text-base font-semibold text-white">
                  {searchQuery || selectedTag
                    ? 'No matching clips'
                    : activeTab === 'pinned'
                      ? 'Your Pinned Vault is empty'
                      : activeTab === 'images'
                        ? 'No synced images yet'
                        : 'Ready for your first clip'}
                </h2>
                <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-zinc-400">
                  {searchQuery || selectedTag
                    ? 'Try a different search query or press Esc to clear filters.'
                    : activeTab === 'pinned'
                      ? 'Press P on any clip to pin permanent snippets, commands, or tokens here.'
                      : 'Press Ctrl+V anywhere on this page to instantly encrypt text or screenshots, or drop an image onto the window.'}
                </p>
                {!searchQuery && !selectedTag && activeTab === 'stream' && (
                  <button
                    type="button"
                    onClick={() => setEditorInitial({ mode: 'create' })}
                    className="accent-btn mt-5 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    Compose Note
                  </button>
                )}
              </div>
            ) : (
              <section aria-label="Encrypted clips" className="flex flex-col gap-2.5">
                {visibleClips.map((clip, idx) => (
                  <ClipCard
                    key={clip.id}
                    clip={clip}
                    index={idx}
                    focused={idx === clampedFocusIdx}
                    recentlyCopied={recentlyCopiedId === clip.id}
                    selectionMode={selectionMode}
                    selected={selectedIds.has(clip.id)}
                    thumbUrl={thumbUrls[clip.id]}
                    onRequestThumb={(c) => void ensureThumbUrl(c)}
                    onToggleSelect={handleToggleSelectClip}
                    onCopy={copyClip}
                    onCopyFullText={copyFullClipText}
                    onDownloadImage={(c) => void downloadClipImage(c)}
                    onConsumeBurn={(c) => void consumeBurnClip(c)}
                    onTogglePin={(c) => void togglePin(c)}
                    onEdit={(c) =>
                      setEditorInitial({
                        mode: 'edit',
                        clipId: c.id,
                        kind: c.kind,
                        text: c.payload?.text ?? '',
                        title: c.payload?.title ?? '',
                        tags: c.payload?.tags ?? [],
                        pinned: c.pinned,
                      })
                    }
                    onDelete={deleteClip}
                    onOpenLightbox={(c) => void openLightbox(c)}
                    onSelectTag={(tag) => setSelectedTag(selectedTag === tag ? null : tag)}
                    onFocus={() => setFocusedIndex(idx)}
                  />
                ))}
              </section>
            )}
          </main>

          {/* Modals & Drawers */}
          <PairModal
            open={pairModalOpen}
            serverUrl={credentials.serverUrl}
            vaultKeyB64={credentials.vaultKeyB64}
            cfAccess={cfAccess}
            onSaveCfAccess={saveCfAccess}
            onGeneratePairingCode={generatePairingCode}
            onClose={() => setPairModalOpen(false)}
          />

          <ClipEditorModal
            initial={editorInitial}
            onClose={() => setEditorInitial(null)}
            onSubmit={async (data) => {
              if (data.mode === 'create') {
                await captureText(data.text, {
                  title: data.title,
                  tags: data.tags,
                  pinned: data.pinned,
                  burnAfterCopy: data.burnAfterCopy,
                });
              } else if (data.clipId) {
                await updateClip(data.clipId, {
                  text: editorInitial?.kind === 'image' ? undefined : data.text,
                  title: data.title,
                  tags: data.tags,
                  pinned: data.pinned,
                });
              }
            }}
          />

          <SettingsDrawer
            open={settingsOpen}
            vaultId={credentials.vaultId}
            currentDeviceId={credentials.deviceId}
            serverUrl={credentials.serverUrl}
            devices={devices}
            devicesLoading={devicesLoading}
            vaultSettings={vaultSettings}
            storageStatus={storageStatus}
            storageLoading={storageLoading}
            unpinnedCount={unpinnedCount}
            cfAccess={cfAccess}
            accentId={accentId}
            auroraEnabled={auroraEnabled}
            imageQuality={imageQuality}
            desktopNotifications={desktopNotifications}
            cacheStats={cacheStats}
            canInstallPwa={Boolean(installPromptEvent)}
            onClose={() => setSettingsOpen(false)}
            onRefreshDevices={loadDevices}
            onRevokeDevice={revokeDevice}
            onRotateVaultKey={rotateVaultKey}
            onSaveCfAccess={saveCfAccess}
            onUpdateDefaultTtl={updateDefaultTtl}
            onRefreshStorage={loadStorageStatus}
            onClearUnpinned={clearUnpinnedClips}
            onSetAccent={setAccent}
            onToggleAurora={toggleAurora}
            onSetImageQuality={setImageQuality}
            onToggleDesktopNotifications={setDesktopNotifications}
            onClearCache={clearLocalCache}
            onInstallPwa={triggerInstallPwa}
            onSignOutAndWipe={signOutAndWipe}
          />

          <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

          <ImageLightbox
            open={Boolean(lightboxClip)}
            title={lightboxClip?.payload?.title || lightboxClip?.payload?.image?.fileName}
            imageUrl={lightboxClip ? fullImageUrls[lightboxClip.id] ?? thumbUrls[lightboxClip.id] ?? null : null}
            loading={lightboxLoading}
            width={lightboxClip?.payload?.image?.width}
            height={lightboxClip?.payload?.image?.height}
            byteSize={lightboxClip?.blobSize ?? lightboxClip?.payload?.image?.byteSize}
            mimeType={lightboxClip?.payload?.image?.mimeType}
            onCopyImage={() => {
              if (lightboxClip) copyClip(lightboxClip);
            }}
            onClose={closeLightbox}
          />

          <DropOverlay visible={draggingImage} />
        </div>
      )}

      <ToastStack
        toasts={toasts}
        onDismiss={dismissToast}
        onUndoDelete={undoDelete}
      />
    </div>
  );
};

export default App;
