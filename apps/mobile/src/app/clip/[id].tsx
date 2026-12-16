import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import * as MediaLibrary from 'expo-media-library';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { ClipEditModal } from '@/components/ClipEditModal';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { SyntaxCodeBlock } from '@/components/SyntaxCodeBlock';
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
import {
  formatBytes,
  formatOtpCode,
  formatRelativeTime,
  normalizeTagInput,
} from '@/utils/format';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

/**
 * Full Clip Detail & Inline Editor + Pure-#000000 Fullscreen Image Lightbox.
 * ZERO Aurora background on image viewer; supports BOTH portrait & landscape.
 */
export default function ClipDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const accent = useAccent();
  const { width, height } = useWindowDimensions();

  const clip = useVaultStore((s) => s.clips.find((c) => c.id === id));
  const updateClip = useVaultStore((s) => s.updateClip);
  const togglePin = useVaultStore((s) => s.togglePin);
  const deleteClip = useVaultStore((s) => s.deleteClip);
  const ensureImageLoaded = useVaultStore((s) => s.ensureImageLoaded);

  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const lockSessionId = useSecurityUiStore((s) => s.lockSessionId);
  const showToast = useToastStore((s) => s.show);

  const [hudVisible, setHudVisible] = useState(true);
  const [loadingFull, setLoadingFull] = useState(false);
  const [savingToPhotos, setSavingToPhotos] = useState(false);
  const [editMetaSession, setEditMetaSession] = useState<number | null>(null);

  // Text inline editor local state
  const [title, setTitle] = useState(clip?.payload?.title ?? '');
  const [tagsRaw, setTagsRaw] = useState((clip?.payload?.tags ?? []).join(' '));
  const [text, setText] = useState(clip?.payload?.text ?? '');
  const [pinned, setPinned] = useState(clip?.pinned ?? false);
  const [savingText, setSavingText] = useState(false);

  const clipId = clip?.id;
  const clipKind = clip?.kind;
  const hasFullUri = Boolean(clip?.localFullUri);
  const blobReady = Boolean(clip?.blobReady);

  useEffect(() => {
    if (!clipId || clipKind !== 'image' || hasFullUri || !blobReady) return;
    let active = true;
    void (async () => {
      setLoadingFull(true);
      await ensureImageLoaded(clipId, 'full');
      if (active) setLoadingFull(false);
    })();
    return () => {
      active = false;
    };
  }, [blobReady, clipId, clipKind, ensureImageLoaded, hasFullUri]);

  if (!clip) {
    return (
      <View style={[styles.emptyContainer, { paddingTop: insets.top + SPACING.lg }]}>
        <Pressable onPress={() => router.back()} style={styles.backPill}>
          <Ionicons name="chevron-back" size={18} color={OLED.textPrimary} />
          <Text style={styles.backPillText}>Back</Text>
        </Pressable>
        <Text style={styles.missingText}>Clip no longer exists.</Text>
      </View>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* Fullscreen Pure-#000000 Image Lightbox (Portrait & Landscape, NO Aurora) */
  /* ------------------------------------------------------------------------ */
  if (clip.kind === 'image') {
    const displayUri = clip.localFullUri ?? clip.localThumbUri;
    const isLandscape = width > height;

    const handleCopyImage = async () => {
      const uri = clip.localFullUri ?? (await ensureImageLoaded(clip.id, 'full'));
      if (!uri) {
        showToast('Full image is still downloading', { tone: 'warning' });
        return;
      }
      const ok = await copyImageFileToClipboard(uri);
      if (ok) {
        triggerHapticSuccess(hapticsEnabled);
        showToast('Image copied to clipboard', { tone: 'success' });
      } else {
        showToast('Image clipboard copy requires iOS native build', { tone: 'warning' });
      }
    };

    const handleSaveToPhotos = async () => {
      setSavingToPhotos(true);
      try {
        const uri = clip.localFullUri ?? (await ensureImageLoaded(clip.id, 'full'));
        if (!uri) {
          showToast('Image is still downloading', { tone: 'warning' });
          return;
        }
        const perm = await MediaLibrary.requestPermissionsAsync(true, ['photo']);
        if (!perm.granted) {
          showToast('Photos permission required to save', { tone: 'warning' });
          return;
        }
        await MediaLibrary.Asset.create(uri);
        triggerHapticSuccess(hapticsEnabled);
        showToast('Saved to Photos', { tone: 'success' });
      } catch {
        triggerHapticError(hapticsEnabled);
        showToast('Could not save image to Photos', { tone: 'danger' });
      } finally {
        setSavingToPhotos(false);
      }
    };

    const handleDeleteImage = () => {
      Alert.alert('Delete image clip?', 'Removes this encrypted image across all devices.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            void deleteClip(clip.id).then(() => {
              triggerHapticWarning(hapticsEnabled);
              router.back();
            });
          },
        },
      ]);
    };

    return (
      <View style={styles.lightboxRoot}>
        <Pressable
          onPress={() => setHudVisible((v) => !v)}
          style={styles.lightboxCanvas}
        >
          {displayUri ? (
            <Image
              source={{ uri: displayUri }}
              style={styles.lightboxImage}
              contentFit="contain"
              transition={150}
            />
          ) : (
            <View style={styles.lightboxLoading}>
              <ActivityIndicator color={accent.primary} size="large" />
              <Text style={styles.loadingLabel}>Decrypting image…</Text>
            </View>
          )}
          {loadingFull && displayUri ? (
            <View style={styles.hiResSpinner}>
              <ActivityIndicator color={accent.primary} size="small" />
            </View>
          ) : null}
        </Pressable>

        {hudVisible ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.lightboxTopHud,
              {
                paddingTop: Math.max(insets.top, SPACING.sm) + 4,
                paddingLeft: Math.max(insets.left, SPACING.md),
                paddingRight: Math.max(insets.right, SPACING.md),
              },
            ]}
          >
            <LiquidGlassSurface
              borderRadius={RADII.pill}
              intensity={60}
              contentStyle={styles.hudTopRow}
            >
              <Pressable onPress={() => router.back()} style={styles.hudIconBtn}>
                <Ionicons name="chevron-back" size={20} color={OLED.textPrimary} />
              </Pressable>

              <View style={styles.hudTitleCol}>
                <Text style={styles.hudTitle} numberOfLines={1}>
                  {clip.payload?.title || 'Encrypted Image'}
                </Text>
                {clip.payload?.image ? (
                  <Text style={styles.hudSub} numberOfLines={1}>
                    {clip.payload.image.width}×{clip.payload.image.height} ·{' '}
                    {formatBytes(clip.payload.image.byteSize)}
                  </Text>
                ) : null}
              </View>

              <Pressable
                onPress={() => setEditMetaSession(lockSessionId)}
                style={styles.hudIconBtn}
                accessibilityLabel="Edit title and tags"
              >
                <Ionicons name="create-outline" size={18} color={OLED.textPrimary} />
              </Pressable>
            </LiquidGlassSurface>
          </View>
        ) : null}

        {hudVisible ? (
          <View
            pointerEvents="box-none"
            style={[
              styles.lightboxBottomHud,
              {
                paddingBottom: Math.max(insets.bottom, SPACING.md),
                paddingLeft: Math.max(insets.left, SPACING.md),
                paddingRight: Math.max(insets.right, SPACING.md),
              },
            ]}
          >
            <LiquidGlassSurface
              borderRadius={RADII.pill}
              intensity={64}
              style={isLandscape ? styles.hudBottomLandscape : undefined}
              contentStyle={styles.hudBottomRow}
            >
              <Pressable
                onPress={() => void handleCopyImage()}
                style={({ pressed }) => [
                  styles.hudActionPrimary,
                  { backgroundColor: accent.primary, opacity: pressed ? 0.8 : 1 },
                ]}
              >
                <Ionicons name="copy-outline" size={16} color={accent.onPrimary} />
                <Text style={[styles.hudActionPrimaryText, { color: accent.onPrimary }]}>
                  Copy Image
                </Text>
              </Pressable>

              <Pressable
                onPress={() => void handleSaveToPhotos()}
                disabled={savingToPhotos}
                style={({ pressed }) => [
                  styles.hudActionBtn,
                  { opacity: pressed || savingToPhotos ? 0.65 : 1 },
                ]}
              >
                <Ionicons name="download-outline" size={18} color={OLED.textPrimary} />
                <Text style={styles.hudActionText}>
                  {savingToPhotos ? 'Saving…' : 'Photos'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  triggerHapticLight(hapticsEnabled);
                  void togglePin(clip.id);
                }}
                style={styles.hudIconBtn}
                accessibilityLabel="Toggle pin"
              >
                <Ionicons
                  name={clip.pinned ? 'bookmark' : 'bookmark-outline'}
                  size={18}
                  color={clip.pinned ? accent.primary : OLED.textPrimary}
                />
              </Pressable>

              <Pressable
                onPress={handleDeleteImage}
                style={styles.hudIconBtn}
                accessibilityLabel="Delete image"
              >
                <Ionicons name="trash-outline" size={18} color={OLED.danger} />
              </Pressable>
            </LiquidGlassSurface>
          </View>
        ) : null}

        {editMetaSession !== null ? (
          <ClipEditModal
            key={`${clip.id}_${editMetaSession}`}
            visible={editMetaSession !== null}
            openedSession={editMetaSession}
            clip={clip}
            accentColor={accent.primary}
            accentBorder={accent.border}
            onClose={() => setEditMetaSession(null)}
            onSave={async (patch) => {
              await updateClip(clip.id, patch);
              triggerHapticSuccess(hapticsEnabled);
              showToast('Image metadata updated', { tone: 'success' });
            }}
          />
        ) : null}
      </View>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* Text Detail & Inline Editor                                              */
  /* ------------------------------------------------------------------------ */
  const smartType = clip.payload?.smartType ?? 'text';
  const smartMeta = clip.payload?.smartMeta;

  const handleSaveText = async () => {
    if (!text.trim()) {
      showToast('Content cannot be empty', { tone: 'warning' });
      return;
    }
    setSavingText(true);
    try {
      await updateClip(clip.id, {
        text,
        title: title.trim() || undefined,
        tags: normalizeTagInput(tagsRaw),
        pinned,
      });
      triggerHapticSuccess(hapticsEnabled);
      showToast('Clip encrypted & updated', { tone: 'success' });
    } catch (err) {
      triggerHapticError(hapticsEnabled);
      showToast(err instanceof Error ? err.message : 'Save failed', { tone: 'danger' });
    } finally {
      setSavingText(false);
    }
  };

  return (
    <View style={[styles.detailRoot, { paddingTop: insets.top + SPACING.sm }]}>
      <View style={styles.detailHeaderWrap}>
        <LiquidGlassSurface
          borderRadius={RADII.xl}
          intensity={56}
          contentStyle={styles.detailHeaderInner}
        >
          <Pressable onPress={() => router.back()} style={styles.backPill}>
            <Ionicons name="chevron-back" size={18} color={OLED.textPrimary} />
            <Text style={styles.backPillText}>Back</Text>
          </Pressable>

          <Text style={styles.detailHeaderTime}>
            {formatRelativeTime(clip.updatedAt)}
          </Text>

          <View style={styles.detailHeaderRight}>
            <Pressable
              onPress={() => {
                void Clipboard.setStringAsync(text);
                triggerHapticSuccess(hapticsEnabled);
                showToast('Copied to clipboard', { tone: 'success' });
              }}
              style={[
                styles.smallPillBtn,
                { backgroundColor: accent.tint, borderColor: accent.border },
              ]}
            >
              <Ionicons name="copy-outline" size={14} color={accent.text} />
              <Text style={[styles.smallPillText, { color: accent.text }]}>Copy</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                void deleteClip(clip.id).then(() => {
                  triggerHapticWarning(hapticsEnabled);
                  router.back();
                });
              }}
              style={styles.hudIconBtn}
            >
              <Ionicons name="trash-outline" size={18} color={OLED.danger} />
            </Pressable>
          </View>
        </LiquidGlassSurface>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.detailScroll,
            { paddingBottom: insets.bottom + SPACING.xxl },
          ]}
        >
          {/* Smart Content Highlight Banner */}
          {smartType === 'otp' && smartMeta?.otpCode ? (
            <Pressable
              onPress={() => {
                void Clipboard.setStringAsync(smartMeta.otpCode!);
                triggerHapticSuccess(hapticsEnabled);
                showToast(`Code ${smartMeta.otpCode} copied`, { tone: 'success' });
              }}
              style={[
                styles.smartBanner,
                { backgroundColor: accent.surface, borderColor: accent.border },
              ]}
            >
              <Text style={[styles.otpLarge, { color: accent.text }]}>
                {formatOtpCode(smartMeta.otpCode)}
              </Text>
              <Text style={styles.smartHint}>Tap to copy 2FA code</Text>
            </Pressable>
          ) : null}

          {smartType === 'url' && smartMeta?.urlHref ? (
            <Pressable
              onPress={() => void Linking.openURL(smartMeta.urlHref!).catch(() => {})}
              style={[
                styles.smartBannerRow,
                { backgroundColor: accent.surface, borderColor: accent.border },
              ]}
            >
              <Ionicons name="open-outline" size={18} color={accent.text} />
              <Text style={[styles.smartLinkText, { color: accent.text }]} numberOfLines={1}>
                Open {smartMeta.urlHost}
              </Text>
            </Pressable>
          ) : null}

          {smartType === 'color' && smartMeta?.colorHex ? (
            <View style={styles.colorBanner}>
              <View
                style={[styles.colorLargeSwatch, { backgroundColor: smartMeta.colorHex }]}
              />
              <Text style={styles.colorLargeHex}>{smartMeta.colorHex}</Text>
            </View>
          ) : null}

          {smartType === 'code' ? (
            <SyntaxCodeBlock
              code={text}
              language={smartMeta?.codeLang}
              maxLines={0}
              accentColor={accent.text}
            />
          ) : null}

          {/* Inline Editor Fields */}
          <Text style={styles.fieldLabel}>Title</Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Optional title"
            placeholderTextColor={OLED.textTertiary}
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>Tags</Text>
          <TextInput
            value={tagsRaw}
            onChangeText={setTagsRaw}
            placeholder="work, ssh, keys"
            placeholderTextColor={OLED.textTertiary}
            autoCapitalize="none"
            style={styles.input}
          />

          <Text style={styles.fieldLabel}>Content</Text>
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            textAlignVertical="top"
            style={styles.textArea}
          />

          <View style={styles.pinRow}>
            <View style={styles.flex}>
              <Text style={styles.pinTitle}>Pin to Vault</Text>
              <Text style={styles.pinSub}>Keep permanently exempt from retention expiry</Text>
            </View>
            <Switch
              value={pinned}
              onValueChange={setPinned}
              trackColor={{ false: 'rgba(255,255,255,0.14)', true: accent.primary }}
              thumbColor="#FFFFFF"
            />
          </View>

          <Pressable
            onPress={() => void handleSaveText()}
            disabled={savingText}
            style={({ pressed }) => [
              styles.saveBtn,
              {
                backgroundColor: accent.primary,
                opacity: pressed || savingText ? 0.78 : 1,
              },
            ]}
          >
            <Text style={[styles.saveBtnText, { color: accent.onPrimary }]}>
              {savingText ? 'Encrypting & Saving…' : 'Save Changes'}
            </Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  emptyContainer: {
    flex: 1,
    backgroundColor: OLED.black,
    paddingHorizontal: SPACING.lg,
    gap: SPACING.xl,
  },
  missingText: {
    color: OLED.textSecondary,
    fontSize: 15,
    textAlign: 'center',
    marginTop: 40,
  },
  lightboxRoot: {
    flex: 1,
    backgroundColor: OLED.black,
  },
  lightboxCanvas: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lightboxImage: {
    width: '100%',
    height: '100%',
  },
  lightboxLoading: {
    alignItems: 'center',
    gap: SPACING.md,
  },
  loadingLabel: {
    color: OLED.textSecondary,
    fontSize: 14,
  },
  hiResSpinner: {
    position: 'absolute',
    top: 100,
    right: 20,
  },
  lightboxTopHud: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  hudTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    paddingVertical: 6,
    gap: SPACING.sm,
  },
  hudTitleCol: {
    flex: 1,
    alignItems: 'center',
  },
  hudTitle: {
    color: OLED.textPrimary,
    fontSize: 14.5,
    fontWeight: '700',
  },
  hudSub: {
    color: OLED.textSecondary,
    fontSize: 11.5,
  },
  lightboxBottomHud: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  hudBottomLandscape: {
    maxWidth: 460,
    width: '100%',
  },
  hudBottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    padding: 6,
  },
  hudActionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADII.pill,
  },
  hudActionPrimaryText: {
    fontSize: 13.5,
    fontWeight: '700',
  },
  hudActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  hudActionText: {
    color: OLED.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  hudIconBtn: {
    width: 38,
    height: 38,
    borderRadius: RADII.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  detailRoot: {
    flex: 1,
    backgroundColor: OLED.obsidian,
  },
  detailHeaderWrap: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
  },
  detailHeaderInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
  },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 6,
    paddingRight: 8,
  },
  backPillText: {
    color: OLED.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  detailHeaderTime: {
    color: OLED.textTertiary,
    fontSize: 12,
    fontWeight: '500',
  },
  detailHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  smallPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  smallPillText: {
    fontSize: 13,
    fontWeight: '700',
  },
  detailScroll: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
  },
  smartBanner: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    alignItems: 'center',
    gap: 4,
  },
  otpLarge: {
    fontFamily: FONTS.mono,
    fontSize: 28,
    fontWeight: '800',
    letterSpacing: 3,
  },
  smartHint: {
    color: OLED.textSecondary,
    fontSize: 12.5,
  },
  smartBannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    borderRadius: RADII.md,
    borderWidth: 1,
    padding: SPACING.md,
  },
  smartLinkText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
  },
  colorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    padding: SPACING.md,
    borderRadius: RADII.md,
    backgroundColor: OLED.cardBg,
    borderWidth: 1,
    borderColor: OLED.specularBorder,
  },
  colorLargeSwatch: {
    width: 48,
    height: 48,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
  },
  colorLargeHex: {
    color: OLED.textPrimary,
    fontFamily: FONTS.mono,
    fontSize: 18,
    fontWeight: '700',
  },
  fieldLabel: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
    marginBottom: -6,
  },
  input: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: OLED.cardBg,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    color: OLED.textPrimary,
    fontSize: 15,
  },
  textArea: {
    minHeight: 160,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: OLED.cardBg,
    padding: SPACING.md,
    color: OLED.textPrimary,
    fontSize: 15,
    lineHeight: 22,
  },
  pinRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  pinTitle: {
    color: OLED.textPrimary,
    fontSize: 15,
    fontWeight: '600',
  },
  pinSub: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    marginTop: 2,
  },
  saveBtn: {
    paddingVertical: 14,
    borderRadius: RADII.md,
    alignItems: 'center',
  },
  saveBtnText: {
    fontSize: 15,
    fontWeight: '700',
  },
});
