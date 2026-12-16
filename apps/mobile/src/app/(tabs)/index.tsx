import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as ImagePicker from 'expo-image-picker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { BRAND, type LocalClip } from '@xclip/shared';
import { CaptureBar } from '@/components/CaptureBar';
import { ClipCard } from '@/components/ClipCard';
import { ClipEditModal } from '@/components/ClipEditModal';
import { ComposeNoteModal } from '@/components/ComposeNoteModal';
import { EmptyState } from '@/components/EmptyState';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { SyncStatusPill } from '@/components/SyncStatusPill';
import {
  triggerHapticError,
  triggerHapticLight,
  triggerHapticSuccess,
  triggerHapticWarning,
} from '@/services/haptics';
import {
  copyImageFileToClipboard,
  prepareImageFile,
  type NativePasteErrorEvent,
  type NativePasteEvent,
} from '@/services/nativeBridge';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { getImageQualityLimits, useSettingsStore } from '@/store/useSettingsStore';
import { useToastStore } from '@/store/useToastStore';
import { useVaultStore } from '@/store/useVaultStore';
import { useAccent } from '@/theme/useAccent';
import { OLED, RADII, SPACING, TAB_BAR_BOTTOM_CLEARANCE } from '@/theme/tokens';

function ListSeparator() {
  return <View style={styles.separator} />;
}

export default function StreamScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useAccent();

  const clips = useVaultStore((s) => s.clips);
  const realtimeStatus = useVaultStore((s) => s.realtimeStatus);
  const pendingCount = useVaultStore((s) => s.pendingCount);
  const syncing = useVaultStore((s) => s.syncing);
  const pullDelta = useVaultStore((s) => s.pullDelta);
  const flushOfflineQueue = useVaultStore((s) => s.flushOfflineQueue);
  const createTextClip = useVaultStore((s) => s.createTextClip);
  const createImageClip = useVaultStore((s) => s.createImageClip);
  const updateClip = useVaultStore((s) => s.updateClip);
  const togglePin = useVaultStore((s) => s.togglePin);
  const deleteClip = useVaultStore((s) => s.deleteClip);
  const restoreDeletedClip = useVaultStore((s) => s.restoreDeletedClip);
  const consumeBurnClip = useVaultStore((s) => s.consumeBurnClip);
  const ensureImageLoaded = useVaultStore((s) => s.ensureImageLoaded);

  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const imageQuality = useSettingsStore((s) => s.imageQuality);
  const lockSessionId = useSecurityUiStore((s) => s.lockSessionId);
  const showToast = useToastStore((s) => s.show);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [composeState, setComposeState] = useState<{
    burn: boolean;
    session: number;
  } | null>(null);
  const [editingClip, setEditingClip] = useState<{
    clip: LocalClip;
    session: number;
  } | null>(null);

  const filteredClips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return clips;
    return clips.filter((clip) => {
      if (clip.sealed || clip.burnAfterCopy) {
        return 'burn sealed secret'.includes(q);
      }
      const p = clip.payload;
      if (!p) return false;
      if (p.text?.toLowerCase().includes(q)) return true;
      if (p.title?.toLowerCase().includes(q)) return true;
      if (p.smartMeta?.urlHost?.toLowerCase().includes(q)) return true;
      if (p.smartType?.toLowerCase().includes(q)) return true;
      if (p.tags?.some((tag) => tag.toLowerCase().includes(q.replace(/^#/, '')))) {
        return true;
      }
      if (clip.kind === 'image' && 'image photo picture'.includes(q)) return true;
      return false;
    });
  }, [clips, searchQuery]);

  const handleManualSync = useCallback(async () => {
    triggerHapticLight(hapticsEnabled);
    setRefreshing(true);
    try {
      await flushOfflineQueue();
      await pullDelta(true);
    } finally {
      setRefreshing(false);
    }
  }, [flushOfflineQueue, hapticsEnabled, pullDelta]);

  const handleNativePaste = useCallback(
    async (event: NativePasteEvent) => {
      try {
        if (event.kind === 'text') {
          await createTextClip({ text: event.text });
          triggerHapticSuccess(hapticsEnabled);
          showToast('Pasted & synced across devices', { tone: 'success' });
        } else {
          showToast('Encrypting & uploading image…', { tone: 'default' });
          await createImageClip(event);
          triggerHapticSuccess(hapticsEnabled);
          showToast('Image encrypted & synced', { tone: 'success' });
        }
      } catch (err) {
        triggerHapticError(hapticsEnabled);
        showToast(
          err instanceof Error ? err.message : 'Failed to sync pasted clip',
          { tone: 'danger' }
        );
      }
    },
    [createImageClip, createTextClip, hapticsEnabled, showToast]
  );

  const handlePasteError = useCallback(
    (event: NativePasteErrorEvent) => {
      triggerHapticWarning(hapticsEnabled);
      showToast(event.message || 'Clipboard is empty', { tone: 'warning' });
    },
    [hapticsEnabled, showToast]
  );

  const handlePickPhoto = useCallback(async () => {
    triggerHapticLight(hapticsEnabled);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 1,
        allowsMultipleSelection: false,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;
      const asset = result.assets[0];
      showToast('Preparing & encrypting image…', { tone: 'default' });
      const limits = getImageQualityLimits(imageQuality);
      const prepared = await prepareImageFile(asset.uri, limits);
      await createImageClip(prepared);
      triggerHapticSuccess(hapticsEnabled);
      showToast('Photo encrypted & synced', { tone: 'success' });
    } catch (err) {
      triggerHapticError(hapticsEnabled);
      showToast(
        err instanceof Error ? err.message : 'Unable to prepare photo',
        { tone: 'danger' }
      );
    }
  }, [createImageClip, hapticsEnabled, imageQuality, showToast]);

  const handleCopyClip = useCallback(
    async (clip: LocalClip) => {
      if (clip.kind !== 'text' || !clip.payload?.text) return;
      await Clipboard.setStringAsync(clip.payload.text);
      triggerHapticLight(hapticsEnabled);
      showToast('Copied to clipboard', { tone: 'success' });
    },
    [hapticsEnabled, showToast]
  );

  const handleCopyOtp = useCallback(
    async (code: string) => {
      await Clipboard.setStringAsync(code);
      triggerHapticSuccess(hapticsEnabled);
      showToast(`Code ${code} copied`, { tone: 'success' });
    },
    [hapticsEnabled, showToast]
  );

  const handleCopyImage = useCallback(
    async (clip: LocalClip) => {
      triggerHapticLight(hapticsEnabled);
      try {
        const uri = clip.localFullUri ?? (await ensureImageLoaded(clip.id, 'full'));
        if (!uri) {
          showToast('Image is still syncing', { tone: 'warning' });
          return;
        }
        const ok = await copyImageFileToClipboard(uri);
        if (ok) {
          triggerHapticSuccess(hapticsEnabled);
          showToast('Image copied to clipboard', { tone: 'success' });
        } else {
          showToast('Image clipboard copy requires iOS native build', {
            tone: 'warning',
          });
        }
      } catch {
        showToast('Failed to copy image', { tone: 'danger' });
      }
    },
    [ensureImageLoaded, hapticsEnabled, showToast]
  );

  const handleConsumeBurn = useCallback(
    async (clip: LocalClip) => {
      try {
        const secret = await consumeBurnClip(clip.id);
        await Clipboard.setStringAsync(secret);
        triggerHapticSuccess(hapticsEnabled);
        showToast('Copied & burned permanently', { tone: 'warning' });
      } catch (err) {
        triggerHapticError(hapticsEnabled);
        showToast(
          err instanceof Error ? err.message : 'Unable to consume burn clip',
          { tone: 'danger' }
        );
      }
    },
    [consumeBurnClip, hapticsEnabled, showToast]
  );

  const handleTogglePin = useCallback(
    async (clip: LocalClip) => {
      triggerHapticLight(hapticsEnabled);
      await togglePin(clip.id);
      showToast(clip.pinned ? 'Removed from Vault' : 'Pinned to Vault', {
        tone: 'default',
      });
    },
    [hapticsEnabled, showToast, togglePin]
  );

  const handleDeleteClip = useCallback(
    async (clip: LocalClip) => {
      triggerHapticWarning(hapticsEnabled);
      const removed = await deleteClip(clip.id);
      if (removed && removed.kind === 'text' && !removed.burnAfterCopy && removed.payload?.text) {
        showToast('Clip deleted', {
          tone: 'default',
          durationMs: 5000,
          action: {
            label: 'Undo',
            onPress: () => {
              void restoreDeletedClip(removed);
            },
          },
        });
      } else {
        showToast('Clip deleted', { tone: 'default' });
      }
    },
    [deleteClip, hapticsEnabled, restoreDeletedClip, showToast]
  );

  const handleOpenDetail = useCallback(
    (clip: LocalClip) => {
      router.push({ pathname: '/clip/[id]', params: { id: clip.id } });
    },
    [router]
  );

  const handleEditClip = useCallback(
    (clip: LocalClip) => {
      setEditingClip({ clip, session: lockSessionId });
    },
    [lockSessionId]
  );

  const handleRequestThumb = useCallback(
    (clipId: string) => {
      void ensureImageLoaded(clipId, 'thumb');
    },
    [ensureImageLoaded]
  );

  const renderItem = useCallback(
    ({ item }: { item: LocalClip }) => (
      <ClipCard
        clip={item}
        accent={accent}
        onCopy={(c) => void handleCopyClip(c)}
        onCopyOtp={(code) => void handleCopyOtp(code)}
        onCopyImage={(c) => void handleCopyImage(c)}
        onConsumeBurn={(c) => void handleConsumeBurn(c)}
        onOpenDetail={handleOpenDetail}
        onTogglePin={(c) => void handleTogglePin(c)}
        onEdit={handleEditClip}
        onDelete={(c) => void handleDeleteClip(c)}
        onRequestThumb={handleRequestThumb}
      />
    ),
    [
      accent,
      handleConsumeBurn,
      handleCopyClip,
      handleCopyImage,
      handleCopyOtp,
      handleDeleteClip,
      handleEditClip,
      handleOpenDetail,
      handleRequestThumb,
      handleTogglePin,
    ]
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + SPACING.sm }]}>
      {/* Frosted Glass Header */}
      <View style={styles.headerWrap}>
        <LiquidGlassSurface
          borderRadius={RADII.xl}
          borderColor={OLED.specularBorder}
          intensity={56}
          contentStyle={styles.headerInner}
        >
          <View style={styles.headerTopRow}>
            <View style={styles.brandBlock}>
              <Text style={styles.brandTitle}>{BRAND.displayName}</Text>
              <SyncStatusPill
                status={realtimeStatus}
                pendingCount={pendingCount}
                syncing={syncing}
                onPress={() => void handleManualSync()}
              />
            </View>

            <Pressable
              onPress={() => {
                triggerHapticLight(hapticsEnabled);
                setSearchOpen((prev) => {
                  if (prev) setSearchQuery('');
                  return !prev;
                });
              }}
              accessibilityLabel="Toggle search"
              style={({ pressed }) => [
                styles.iconCircle,
                searchOpen && {
                  backgroundColor: accent.tint,
                  borderColor: accent.border,
                },
                { opacity: pressed ? 0.72 : 1 },
              ]}
            >
              <Ionicons
                name={searchOpen ? 'close' : 'search'}
                size={17}
                color={searchOpen ? accent.text : OLED.textPrimary}
              />
            </Pressable>
          </View>

          {searchOpen ? (
            <View style={styles.searchRow}>
              <Ionicons name="search" size={15} color={OLED.textTertiary} />
              <TextInput
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder="Search clips, #tags, URLs, codes…"
                placeholderTextColor={OLED.textTertiary}
                autoFocus
                autoCapitalize="none"
                style={styles.searchInput}
              />
              {searchQuery.length > 0 ? (
                <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                  <Ionicons name="close-circle" size={16} color={OLED.textTertiary} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </LiquidGlassSurface>
      </View>

      {/* Primary Capture Bar with unclipped full-opacity NativePasteButton */}
      <CaptureBar
        accent={accent}
        imageQuality={imageQuality}
        onPaste={(e) => void handleNativePaste(e)}
        onPasteError={handlePasteError}
        onPickPhoto={() => void handlePickPhoto()}
        onComposeNote={() => {
          triggerHapticLight(hapticsEnabled);
          setComposeState({ burn: false, session: lockSessionId });
        }}
        onComposeBurn={() => {
          triggerHapticLight(hapticsEnabled);
          setComposeState({ burn: true, session: lockSessionId });
        }}
      />

      {/* 60fps Scrollable Clip Stream */}
      <FlatList
        data={filteredClips}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={undefined}
        ListFooterComponent={undefined}
        contentContainerStyle={[
          styles.listContent,
          { paddingBottom: TAB_BAR_BOTTOM_CLEARANCE + insets.bottom },
        ]}
        ItemSeparatorComponent={ListSeparator}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void handleManualSync()}
            tintColor={accent.primary}
          />
        }
        ListEmptyComponent={
          <EmptyState
            icon={searchQuery ? 'search-outline' : 'flash-outline'}
            title={searchQuery ? 'No matching clips' : 'Ready for instant sync'}
            subtitle={
              searchQuery
                ? 'Try another keyword, domain, or #tag.'
                : 'Tap Paste above or press Ctrl+V on desktop to beam text, codes, links, and photos across your devices.'
            }
            accentColor={accent.primary}
            accentTint={accent.tint}
            accentBorder={accent.border}
            actionLabel={searchQuery ? 'Clear Search' : 'Compose Note'}
            onAction={() => {
              if (searchQuery) {
                setSearchQuery('');
              } else {
                setComposeState({ burn: false, session: lockSessionId });
              }
            }}
          />
        }
      />

      {/* Compose / Burn Modal */}
      {composeState ? (
        <ComposeNoteModal
          key={`compose_${composeState.burn ? 'burn' : 'note'}_${composeState.session}`}
          visible={Boolean(composeState)}
          openedSession={composeState.session}
          initialBurn={composeState.burn}
          accentColor={accent.primary}
          accentTint={accent.tint}
          accentBorder={accent.border}
          onClose={() => setComposeState(null)}
          onSubmit={async (data) => {
            await createTextClip(data);
            triggerHapticSuccess(hapticsEnabled);
            showToast(
              data.burnAfterCopy
                ? 'Sealed burn-after-paste clip sent'
                : 'Encrypted & synced',
              { tone: data.burnAfterCopy ? 'warning' : 'success' }
            );
          }}
        />
      ) : null}

      {/* Edit Modal */}
      {editingClip ? (
        <ClipEditModal
          key={`${editingClip.clip.id}_${editingClip.session}`}
          visible={Boolean(editingClip)}
          openedSession={editingClip.session}
          clip={editingClip.clip}
          accentColor={accent.primary}
          accentBorder={accent.border}
          onClose={() => setEditingClip(null)}
          onSave={async (patch) => {
            await updateClip(editingClip.clip.id, patch);
            triggerHapticSuccess(hapticsEnabled);
            showToast('Snippet updated', { tone: 'success' });
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  headerWrap: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xs,
  },
  headerInner: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    gap: SPACING.sm,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  brandBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flexShrink: 1,
  },
  brandTitle: {
    color: OLED.textPrimary,
    fontSize: 19,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADII.md,
    backgroundColor: 'rgba(0, 0, 0, 0.42)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
  },
  searchInput: {
    flex: 1,
    color: OLED.textPrimary,
    fontSize: 14,
    padding: 0,
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
  },
  separator: {
    height: SPACING.md,
  },
});
