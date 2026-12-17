import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import * as MediaLibrary from 'expo-media-library';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { LocalClip } from '@xclip/shared';
import { BatchActionBar } from '@/components/BatchActionBar';
import { ClipCard } from '@/components/ClipCard';
import { ClipEditModal } from '@/components/ClipEditModal';
import { EmptyState } from '@/components/EmptyState';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import {
  triggerHapticError,
  triggerHapticLight,
  triggerHapticSuccess,
  triggerHapticWarning,
} from '@/services/haptics';
import { copyImageFileToClipboard } from '@/services/nativeBridge';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useToastStore } from '@/store/useToastStore';
import { useVaultStore } from '@/store/useVaultStore';
import { useAccent } from '@/theme/useAccent';
import { OLED, RADII, SPACING, TAB_BAR_BOTTOM_CLEARANCE } from '@/theme/tokens';
import {
  buildBatchCopyText,
  collectCopyableTextClips,
  collectSavableImageClips,
} from '@/utils/batch';

function ListSeparator() {
  return <View style={styles.separator} />;
}

export default function VaultScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useAccent();

  const clips = useVaultStore((s) => s.clips);
  const updateClip = useVaultStore((s) => s.updateClip);
  const togglePin = useVaultStore((s) => s.togglePin);
  const deleteClip = useVaultStore((s) => s.deleteClip);
  const deleteClips = useVaultStore((s) => s.deleteClips);
  const restoreDeletedClip = useVaultStore((s) => s.restoreDeletedClip);
  const ensureImageLoaded = useVaultStore((s) => s.ensureImageLoaded);

  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const lockSessionId = useSecurityUiStore((s) => s.lockSessionId);
  const showToast = useToastStore((s) => s.show);

  const [query, setQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [editingClip, setEditingClip] = useState<{
    clip: LocalClip;
    session: number;
  } | null>(null);

  const pinnedClips = useMemo(
    () => clips.filter((c) => c.pinned && !c.burnAfterCopy),
    [clips]
  );

  const availableTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const clip of pinnedClips) {
      for (const tag of clip.payload?.tags ?? []) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [pinnedClips]);

  const activeTag =
    selectedTag && availableTags.includes(selectedTag) ? selectedTag : null;

  const visibleClips = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pinnedClips.filter((clip) => {
      if (activeTag && !(clip.payload?.tags ?? []).includes(activeTag)) {
        return false;
      }
      if (!q) return true;
      const p = clip.payload;
      if (!p) return false;
      return (
        Boolean(p.title?.toLowerCase().includes(q)) ||
        Boolean(p.text?.toLowerCase().includes(q)) ||
        Boolean(p.tags?.some((t) => t.toLowerCase().includes(q.replace(/^#/, ''))))
      );
    });
  }, [activeTag, pinnedClips, query]);

  const copyableTextCount = useMemo(
    () => collectCopyableTextClips(visibleClips, selectedIds).length,
    [selectedIds, visibleClips]
  );

  const savableImages = useMemo(
    () => collectSavableImageClips(visibleClips, selectedIds),
    [selectedIds, visibleClips]
  );

  const selectedVisibleCount = useMemo(
    () => visibleClips.filter((c) => selectedIds.has(c.id)).length,
    [selectedIds, visibleClips]
  );

  const exitSelectionMode = useCallback(() => {
    setSelectionMode(false);
    setSelectedIds(new Set());
  }, []);

  const handleToggleSelectClip = useCallback(
    (clip: LocalClip) => {
      triggerHapticLight(hapticsEnabled);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(clip.id)) next.delete(clip.id);
        else next.add(clip.id);
        return next;
      });
    },
    [hapticsEnabled]
  );

  const handleToggleSelectAll = useCallback(() => {
    triggerHapticLight(hapticsEnabled);
    setSelectedIds((prev) => {
      const allSelected =
        visibleClips.length > 0 && visibleClips.every((c) => prev.has(c.id));
      if (allSelected) return new Set();
      return new Set(visibleClips.map((c) => c.id));
    });
  }, [hapticsEnabled, visibleClips]);

  const handleBatchCopyAll = useCallback(async () => {
    const batch = buildBatchCopyText(visibleClips, selectedIds);
    if (batch.count === 0) return;
    await Clipboard.setStringAsync(batch.text);
    triggerHapticSuccess(hapticsEnabled);
    showToast(
      `Copied ${batch.count} ${batch.count === 1 ? 'snippet' : 'snippets'}`,
      { tone: 'success' }
    );
    exitSelectionMode();
  }, [exitSelectionMode, hapticsEnabled, selectedIds, showToast, visibleClips]);

  const handleBatchSavePhotos = useCallback(async () => {
    if (savableImages.length === 0 || savingPhotos) return;
    setSavingPhotos(true);
    try {
      const perm = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
      if (!perm.granted) {
        showToast('Photos permission required to save', { tone: 'warning' });
        return;
      }
      let saved = 0;
      for (const clip of savableImages) {
        const uri = clip.localFullUri ?? (await ensureImageLoaded(clip.id, 'full'));
        if (uri) {
          await MediaLibrary.Asset.create(uri);
          saved += 1;
        }
      }
      triggerHapticSuccess(hapticsEnabled);
      showToast(
        saved > 0
          ? `Saved ${saved} ${saved === 1 ? 'photo' : 'photos'} to Photos`
          : 'No photos ready to save',
        { tone: saved > 0 ? 'success' : 'warning' }
      );
      exitSelectionMode();
    } catch {
      triggerHapticError(hapticsEnabled);
      showToast('Could not save selected photos', { tone: 'danger' });
    } finally {
      setSavingPhotos(false);
    }
  }, [ensureImageLoaded, exitSelectionMode, hapticsEnabled, savableImages, savingPhotos, showToast]);

  const handleBatchDeleteSelected = useCallback(async () => {
    const ids = visibleClips
      .filter((c) => selectedIds.has(c.id))
      .map((c) => c.id);
    if (ids.length === 0) return;
    triggerHapticWarning(hapticsEnabled);
    const count = await deleteClips(ids);
    showToast(`Deleted ${count} ${count === 1 ? 'snippet' : 'snippets'}`, {
      tone: 'default',
    });
    exitSelectionMode();
  }, [deleteClips, exitSelectionMode, hapticsEnabled, selectedIds, showToast, visibleClips]);

  const handleCopy = useCallback(
    async (clip: LocalClip) => {
      if (clip.kind !== 'text' || !clip.payload?.text) return;
      await Clipboard.setStringAsync(clip.payload.text);
      triggerHapticLight(hapticsEnabled);
      showToast('Copied snippet', { tone: 'success' });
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
      const uri = clip.localFullUri ?? (await ensureImageLoaded(clip.id, 'full'));
      if (!uri) {
        showToast('Image is still syncing', { tone: 'warning' });
        return;
      }
      const ok = await copyImageFileToClipboard(uri);
      if (ok) {
        triggerHapticSuccess(hapticsEnabled);
        showToast('Image copied to clipboard', { tone: 'success' });
      }
    },
    [ensureImageLoaded, hapticsEnabled, showToast]
  );

  const handleDelete = useCallback(
    async (clip: LocalClip) => {
      triggerHapticWarning(hapticsEnabled);
      const removed = await deleteClip(clip.id);
      if (removed && removed.kind === 'text' && removed.payload?.text) {
        showToast('Snippet deleted', {
          durationMs: 5000,
          action: {
            label: 'Undo',
            onPress: () => void restoreDeletedClip(removed),
          },
        });
      } else {
        showToast('Snippet deleted');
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
        selectionMode={selectionMode}
        selected={selectedIds.has(item.id)}
        onToggleSelect={handleToggleSelectClip}
        onCopy={(c) => void handleCopy(c)}
        onCopyOtp={(code) => void handleCopyOtp(code)}
        onCopyImage={(c) => void handleCopyImage(c)}
        onOpenDetail={handleOpenDetail}
        onTogglePin={(c) => {
          triggerHapticLight(hapticsEnabled);
          void togglePin(c.id);
          showToast('Unpinned from Vault');
        }}
        onEdit={(c) => setEditingClip({ clip: c, session: lockSessionId })}
        onDelete={(c) => void handleDelete(c)}
        onRequestThumb={handleRequestThumb}
      />
    ),
    [
      accent,
      handleCopy,
      handleCopyImage,
      handleCopyOtp,
      handleDelete,
      handleOpenDetail,
      handleRequestThumb,
      handleToggleSelectClip,
      hapticsEnabled,
      lockSessionId,
      selectedIds,
      selectionMode,
      showToast,
      togglePin,
    ]
  );

  return (
    <View style={[styles.screen, { paddingTop: insets.top + SPACING.sm }]}>
      {/* Frosted Header + Instant Local Search */}
      <View style={styles.headerWrap}>
        <LiquidGlassSurface
          borderRadius={RADII.xl}
          borderColor={OLED.specularBorder}
          intensity={56}
          contentStyle={styles.headerInner}
        >
          <View style={styles.titleRow}>
            <Text style={styles.title}>Vault</Text>
            <View style={styles.titleActions}>
              {visibleClips.length > 0 || selectionMode ? (
                <Pressable
                  onPress={() => {
                    triggerHapticLight(hapticsEnabled);
                    if (selectionMode) exitSelectionMode();
                    else setSelectionMode(true);
                  }}
                  accessibilityLabel={selectionMode ? 'Exit selection mode' : 'Select snippets'}
                  style={({ pressed }) => [
                    styles.selectPill,
                    selectionMode && {
                      backgroundColor: accent.tint,
                      borderColor: accent.border,
                    },
                    { opacity: pressed ? 0.72 : 1 },
                  ]}
                >
                  <Text
                    style={[
                      styles.selectPillText,
                      { color: selectionMode ? accent.text : OLED.textSecondary },
                    ]}
                  >
                    {selectionMode ? 'Done' : 'Select'}
                  </Text>
                </Pressable>
              ) : null}

              <View
                style={[
                  styles.countPill,
                  { backgroundColor: accent.tint, borderColor: accent.border },
                ]}
              >
                <Text style={[styles.countText, { color: accent.text }]}>
                  {pinnedClips.length} pinned
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.searchRow}>
            <Ionicons name="search" size={15} color={OLED.textTertiary} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Filter pinned snippets or #tags…"
              placeholderTextColor={OLED.textTertiary}
              autoCapitalize="none"
              style={styles.searchInput}
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={8}>
                <Ionicons name="close-circle" size={16} color={OLED.textTertiary} />
              </Pressable>
            ) : null}
          </View>
        </LiquidGlassSurface>
      </View>

      {/* Tag Filter Chips */}
      {availableTags.length > 0 ? (
        <View style={styles.tagsBar}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tagsScroll}
          >
            <Pressable
              onPress={() => {
                triggerHapticLight(hapticsEnabled);
                setSelectedTag(null);
              }}
              style={[
                styles.tagChip,
                !activeTag && {
                  backgroundColor: accent.tint,
                  borderColor: accent.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.tagChipText,
                  !activeTag && { color: accent.text, fontWeight: '700' },
                ]}
              >
                All
              </Text>
            </Pressable>

            {availableTags.map((tag) => {
              const selected = activeTag === tag;
              return (
                <Pressable
                  key={tag}
                  onPress={() => {
                    triggerHapticLight(hapticsEnabled);
                    setSelectedTag(selected ? null : tag);
                  }}
                  style={[
                    styles.tagChip,
                    selected && {
                      backgroundColor: accent.tint,
                      borderColor: accent.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.tagChipText,
                      selected && { color: accent.text, fontWeight: '700' },
                    ]}
                  >
                    #{tag}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      <FlatList
        data={visibleClips}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={undefined}
        ListFooterComponent={undefined}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingBottom:
              TAB_BAR_BOTTOM_CLEARANCE +
              insets.bottom +
              (selectionMode ? 116 : 0),
          },
        ]}
        ItemSeparatorComponent={ListSeparator}
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={
          <EmptyState
            icon="bookmark-outline"
            title={
              pinnedClips.length === 0
                ? 'Your Vault is empty'
                : 'No matching snippets'
            }
            subtitle={
              pinnedClips.length === 0
                ? 'Pin important snippets, commands, addresses, or keys from the Stream so they never auto-expire.'
                : 'Clear your tag or search filter to see all pinned clips.'
            }
            accentColor={accent.primary}
            accentTint={accent.tint}
            accentBorder={accent.border}
            actionLabel={
              pinnedClips.length > 0 ? 'Reset Filters' : undefined
            }
            onAction={
              pinnedClips.length > 0
                ? () => {
                    setQuery('');
                    setSelectedTag(null);
                  }
                : undefined
            }
          />
        }
      />

      <BatchActionBar
        visible={selectionMode}
        selectedCount={selectedVisibleCount}
        totalCount={visibleClips.length}
        copyableTextCount={copyableTextCount}
        savableImageCount={savableImages.length}
        savingPhotos={savingPhotos}
        accent={accent}
        onToggleSelectAll={handleToggleSelectAll}
        onCopyAll={() => void handleBatchCopyAll()}
        onSaveAllPhotos={() => void handleBatchSavePhotos()}
        onDeleteSelected={() => void handleBatchDeleteSelected()}
      />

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
    paddingBottom: SPACING.sm,
  },
  headerInner: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    gap: SPACING.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    color: OLED.textPrimary,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  titleActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  selectPill: {
    paddingHorizontal: 11,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  selectPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  countText: {
    fontSize: 12,
    fontWeight: '700',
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
  tagsBar: {
    paddingBottom: SPACING.sm,
  },
  tagsScroll: {
    paddingHorizontal: SPACING.lg,
    gap: 8,
  },
  tagChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.pill,
    backgroundColor: OLED.cardBg,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  tagChipText: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  listContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
  },
  separator: {
    height: SPACING.md,
  },
});
