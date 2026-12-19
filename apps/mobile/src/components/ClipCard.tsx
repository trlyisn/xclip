import React, { useEffect, useRef } from 'react';
import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from 'react-native-gesture-handler/ReanimatedSwipeable';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import type { AccentTheme, LocalClip } from '@xclip/shared';
import { SyntaxCodeBlock } from '@/components/SyntaxCodeBlock';
import {
  formatBytes,
  formatOtpCode,
  formatRelativeTime,
} from '@/utils/format';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

export interface ClipCardProps {
  clip: LocalClip;
  accent: AccentTheme;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (clip: LocalClip) => void;
  onCopy: (clip: LocalClip) => void;
  onCopyOtp?: (code: string) => void;
  onCopyImage?: (clip: LocalClip) => void;
  onConsumeBurn?: (clip: LocalClip) => void;
  onOpenDetail: (clip: LocalClip) => void;
  onTogglePin: (clip: LocalClip) => void;
  onEdit: (clip: LocalClip) => void;
  onDelete: (clip: LocalClip) => void;
  onRequestThumb?: (clipId: string) => void;
}

/**
 * 60fps Scrollable Clip Card:
 * Strictly ZERO live BlurView inside rows — crisp translucent OLED glass + 1px specular hairline.
 */
export const ClipCard = React.memo(function ClipCard({
  clip,
  accent,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onCopy,
  onCopyOtp,
  onCopyImage,
  onConsumeBurn,
  onOpenDetail,
  onTogglePin,
  onEdit,
  onDelete,
  onRequestThumb,
}: ClipCardProps) {
  const swipeableRef = useRef<SwipeableMethods | null>(null);

  useEffect(() => {
    if (clip.kind === 'image' && clip.blobReady && !clip.localThumbUri) {
      onRequestThumb?.(clip.id);
    }
  }, [clip.blobReady, clip.id, clip.kind, clip.localThumbUri, onRequestThumb]);

  const isSealedBurn = clip.burnAfterCopy || clip.sealed;
  const payload = clip.payload;
  const smartType = payload?.smartType ?? 'text';
  const smartMeta = payload?.smartMeta;
  const text = payload?.text ?? '';
  const tags = payload?.tags ?? [];

  const renderLeftActions = (
    _progress: unknown,
    _translation: unknown,
    swipeable: SwipeableMethods
  ) => (
    <Pressable
      onPress={() => {
        swipeable.close();
        onTogglePin(clip);
      }}
      style={[
        styles.swipeAction,
        styles.swipeLeftAction,
        { backgroundColor: accent.tint, borderColor: accent.border },
      ]}
    >
      <Ionicons
        name={clip.pinned ? 'bookmark-outline' : 'bookmark'}
        size={19}
        color={accent.text}
      />
      <Text style={[styles.swipeActionText, { color: accent.text }]}>
        {clip.pinned ? 'Unpin' : 'Pin'}
      </Text>
    </Pressable>
  );

  const renderRightActions = (
    _progress: unknown,
    _translation: unknown,
    swipeable: SwipeableMethods
  ) => (
    <Pressable
      onPress={() => {
        swipeable.close();
        onDelete(clip);
      }}
      style={[styles.swipeAction, styles.swipeRightAction]}
    >
      <Ionicons name="trash-outline" size={19} color={OLED.danger} />
      <Text style={[styles.swipeActionText, { color: OLED.danger }]}>Delete</Text>
    </Pressable>
  );

  const wrapSwipeable = (node: React.ReactElement) => {
    if (selectionMode) return node;
    return (
      <ReanimatedSwipeable
        ref={swipeableRef}
        friction={2}
        leftThreshold={56}
        rightThreshold={56}
        overshootLeft={false}
        overshootRight={false}
        renderLeftActions={!isSealedBurn ? renderLeftActions : undefined}
        renderRightActions={renderRightActions}
        onSwipeableOpen={(direction) => {
          swipeableRef.current?.close();
          if (direction === 'right' && !isSealedBurn) {
            onTogglePin(clip);
          } else if (direction === 'left') {
            onDelete(clip);
          }
        }}
      >
        {node}
      </ReanimatedSwipeable>
    );
  };

  if (isSealedBurn) {
    return wrapSwipeable(
      <Pressable
        onPress={selectionMode ? () => onToggleSelect?.(clip) : undefined}
        disabled={!selectionMode}
        style={[
          styles.card,
          styles.burnCard,
          selectionMode && selected
            ? { borderColor: accent.primary, backgroundColor: accent.surface }
            : undefined,
        ]}
      >
        <View style={styles.burnTopRow}>
          <View style={styles.burnBadge}>
            <Ionicons name="flame" size={14} color={OLED.warning} />
            <Text style={styles.burnBadgeText}>Sealed · Burn after paste</Text>
          </View>
          <View style={styles.metaRight}>
            <Text style={styles.timeText}>{formatRelativeTime(clip.updatedAt)}</Text>
            {selectionMode ? (
              <View
                style={[
                  styles.selectRing,
                  selected
                    ? { backgroundColor: accent.primary, borderColor: accent.primary }
                    : undefined,
                ]}
              >
                {selected ? (
                  <Ionicons name="checkmark" size={13} color={accent.onPrimary} />
                ) : null}
              </View>
            ) : null}
          </View>
        </View>

        <Text style={styles.burnDesc}>
          Encrypted one-time secret. Copying reveals and permanently destroys it on every device.
        </Text>

        {!selectionMode ? (
          <View style={styles.burnActions}>
            <Pressable
              onPress={() => onConsumeBurn?.(clip)}
              style={({ pressed }) => [
                styles.burnCopyBtn,
                { opacity: pressed ? 0.82 : 1 },
              ]}
            >
              <Ionicons name="flame" size={16} color="#000000" />
              <Text style={styles.burnCopyBtnText}>Copy & Burn</Text>
            </Pressable>

            <Pressable
              onPress={() => onDelete(clip)}
              accessibilityLabel="Delete sealed clip"
              style={({ pressed }) => [
                styles.burnDeleteBtn,
                { opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Ionicons name="trash-outline" size={16} color={OLED.danger} />
            </Pressable>
          </View>
        ) : null}
      </Pressable>
    );
  }

  const cardBorder =
    selectionMode && selected
      ? accent.primary
      : clip.pinned
        ? accent.border
        : OLED.specularBorder;

  return wrapSwipeable(
    <Pressable
      onPress={() => {
        if (selectionMode) {
          onToggleSelect?.(clip);
          return;
        }
        if (clip.kind === 'image') onOpenDetail(clip);
        else onCopy(clip);
      }}
      style={({ pressed }) => [
        styles.card,
        {
          borderColor: cardBorder,
          backgroundColor:
            selectionMode && selected
              ? accent.surface
              : pressed
                ? OLED.cardBgPressed
                : OLED.cardBg,
        },
      ]}
    >
      {/* Top Meta Row */}
      <View style={styles.metaRow}>
        <View style={styles.metaLeft}>
          {clip.pinned ? (
            <View
              style={[
                styles.badgePill,
                { backgroundColor: accent.tint, borderColor: accent.border },
              ]}
            >
              <Ionicons name="bookmark" size={11} color={accent.text} />
              <Text style={[styles.badgeText, { color: accent.text }]}>Pinned</Text>
            </View>
          ) : null}

          {clip.kind === 'image' ? (
            <View style={styles.neutralBadge}>
              <Ionicons name="image-outline" size={11} color={OLED.textSecondary} />
              <Text style={styles.neutralBadgeText}>
                {payload?.image
                  ? `${payload.image.width}×${payload.image.height} · ${formatBytes(payload.image.byteSize)}`
                  : 'Image'}
              </Text>
            </View>
          ) : smartType === 'otp' ? (
            <View
              style={[
                styles.badgePill,
                { backgroundColor: accent.tint, borderColor: accent.border },
              ]}
            >
              <Ionicons name="key-outline" size={11} color={accent.text} />
              <Text style={[styles.badgeText, { color: accent.text }]}>2FA Code</Text>
            </View>
          ) : smartType === 'url' && smartMeta?.urlHost ? (
            <View style={styles.neutralBadge}>
              <Ionicons name="globe-outline" size={11} color={OLED.textSecondary} />
              <Text style={styles.neutralBadgeText} numberOfLines={1}>
                {smartMeta.urlHost}
              </Text>
            </View>
          ) : smartType === 'color' ? (
            <View style={styles.neutralBadge}>
              <Ionicons name="color-palette-outline" size={11} color={OLED.textSecondary} />
              <Text style={styles.neutralBadgeText}>Color</Text>
            </View>
          ) : smartType === 'code' ? (
            <View style={styles.neutralBadge}>
              <Ionicons name="code-slash-outline" size={11} color={OLED.textSecondary} />
              <Text style={styles.neutralBadgeText}>
                {smartMeta?.codeLang?.toUpperCase() ?? 'CODE'}
              </Text>
            </View>
          ) : null}

          {clip.pendingSync ? (
            <View style={styles.pendingDot} />
          ) : null}
        </View>

        <View style={styles.metaRight}>
          <Text style={styles.timeText}>{formatRelativeTime(clip.updatedAt)}</Text>
          {selectionMode ? (
            <View
              style={[
                styles.selectRing,
                selected
                  ? { backgroundColor: accent.primary, borderColor: accent.primary }
                  : undefined,
              ]}
            >
              {selected ? (
                <Ionicons name="checkmark" size={13} color={accent.onPrimary} />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>

      {/* Optional Custom Title */}
      {payload?.title ? (
        <Text style={styles.titleText} numberOfLines={1}>
          {payload.title}
        </Text>
      ) : null}

      {/* Main Smart Content */}
      {clip.decryptError ? (
        <Text style={styles.errorText}>Unable to decrypt: {clip.decryptError}</Text>
      ) : clip.kind === 'image' ? (
        <View style={styles.imageSection}>
          <Pressable
            onPress={() => onOpenDetail(clip)}
            style={styles.thumbFrame}
          >
            {clip.localThumbUri ? (
              <Image
                source={{ uri: clip.localThumbUri }}
                style={styles.thumbImage}
                contentFit="cover"
                transition={150}
              />
            ) : (
              <View style={styles.thumbPlaceholder}>
                <Ionicons name="lock-closed-outline" size={20} color={OLED.textTertiary} />
                <Text style={styles.thumbPlaceholderText}>
                  {clip.blobReady ? 'Decrypting thumbnail…' : 'Uploading encrypted image…'}
                </Text>
              </View>
            )}
          </Pressable>

          <View style={styles.imageQuickRow}>
            <Pressable
              onPress={() => onCopyImage?.(clip)}
              style={({ pressed }) => [
                styles.quickPill,
                {
                  backgroundColor: accent.tint,
                  borderColor: accent.border,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <Ionicons name="copy-outline" size={13} color={accent.text} />
              <Text style={[styles.quickPillText, { color: accent.text }]}>
                Copy Image
              </Text>
            </Pressable>

            <Pressable
              onPress={() => onOpenDetail(clip)}
              style={({ pressed }) => [
                styles.quickPill,
                styles.quickPillNeutral,
                { opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Ionicons name="expand-outline" size={13} color={OLED.textSecondary} />
              <Text style={styles.quickPillNeutralText}>Fullscreen</Text>
            </Pressable>
          </View>
        </View>
      ) : smartType === 'otp' && smartMeta?.otpCode ? (
        <View style={styles.otpSection}>
          <Pressable
            onPress={() => onCopyOtp?.(smartMeta.otpCode!)}
            style={({ pressed }) => [
              styles.otpPill,
              {
                backgroundColor: accent.surfaceStrong,
                borderColor: accent.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}
          >
            <Text style={[styles.otpCodeText, { color: accent.text }]}>
              {formatOtpCode(smartMeta.otpCode)}
            </Text>
            <View style={[styles.otpCopyBadge, { backgroundColor: accent.primary }]}>
              <Text style={styles.otpCopyBadgeText}>Copy Code</Text>
            </View>
          </Pressable>
          {text.trim() !== smartMeta.otpCode ? (
            <Text style={styles.bodySecondary} numberOfLines={2}>
              {text}
            </Text>
          ) : null}
        </View>
      ) : smartType === 'url' ? (
        <View style={styles.urlSection}>
          <Text
            style={[styles.urlText, { color: accent.text }]}
            numberOfLines={2}
          >
            {text}
          </Text>
          <View style={styles.urlActions}>
            <Pressable
              onPress={() => onCopy(clip)}
              style={({ pressed }) => [
                styles.quickPill,
                {
                  backgroundColor: accent.tint,
                  borderColor: accent.border,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}
            >
              <Ionicons name="copy-outline" size={13} color={accent.text} />
              <Text style={[styles.quickPillText, { color: accent.text }]}>Copy</Text>
            </Pressable>

            <Pressable
              onPress={() => {
                const href = smartMeta?.urlHref ?? text.trim();
                void Linking.openURL(href).catch(() => {});
              }}
              style={({ pressed }) => [
                styles.quickPill,
                styles.quickPillNeutral,
                { opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Ionicons name="open-outline" size={13} color={OLED.textSecondary} />
              <Text style={styles.quickPillNeutralText}>Open</Text>
            </Pressable>
          </View>
        </View>
      ) : smartType === 'color' && smartMeta?.colorHex ? (
        <View style={styles.colorRow}>
          <View
            style={[
              styles.colorSwatch,
              { backgroundColor: smartMeta.colorHex },
            ]}
          />
          <View style={styles.colorInfo}>
            <Text style={styles.colorHexText}>{smartMeta.colorHex}</Text>
            {text.trim().toUpperCase() !== smartMeta.colorHex.toUpperCase() ? (
              <Text style={styles.bodySecondary} numberOfLines={1}>
                {text}
              </Text>
            ) : null}
          </View>
        </View>
      ) : smartType === 'code' ? (
        <SyntaxCodeBlock
          code={text}
          language={smartMeta?.codeLang}
          maxLines={5}
          accentColor={accent.text}
        />
      ) : (
        <Text style={styles.bodyPrimary} numberOfLines={4}>
          {text}
        </Text>
      )}

      {/* Tags */}
      {tags.length > 0 ? (
        <View style={styles.tagsRow}>
          {tags.map((tag) => (
            <View key={tag} style={styles.tagChip}>
              <Text style={styles.tagText}>#{tag}</Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* Compact Footer Actions */}
      {!selectionMode ? (
        <View style={styles.footerRow}>
          <Text style={styles.tapHint}>
            {clip.kind === 'image' ? 'Tap preview to inspect' : 'Tap card to copy'}
          </Text>
          <View style={styles.iconActions}>
            <Pressable
              onPress={() => onTogglePin(clip)}
              hitSlop={8}
              accessibilityLabel={clip.pinned ? 'Unpin' : 'Pin'}
              style={({ pressed }) => [
                styles.iconBtn,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons
                name={clip.pinned ? 'bookmark' : 'bookmark-outline'}
                size={16}
                color={clip.pinned ? accent.primary : OLED.textTertiary}
              />
            </Pressable>

            <Pressable
              onPress={() => onEdit(clip)}
              hitSlop={8}
              accessibilityLabel="Edit clip"
              style={({ pressed }) => [
                styles.iconBtn,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="create-outline" size={16} color={OLED.textTertiary} />
            </Pressable>

            <Pressable
              onPress={() => onOpenDetail(clip)}
              hitSlop={8}
              accessibilityLabel="Open details"
              style={({ pressed }) => [
                styles.iconBtn,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="chevron-forward" size={16} color={OLED.textTertiary} />
            </Pressable>

            <Pressable
              onPress={() => onDelete(clip)}
              hitSlop={8}
              accessibilityLabel="Delete clip"
              style={({ pressed }) => [
                styles.iconBtn,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="trash-outline" size={16} color={OLED.danger} />
            </Pressable>
          </View>
        </View>
      ) : null}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  swipeAction: {
    width: 84,
    borderRadius: RADII.lg,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  swipeLeftAction: {
    marginRight: SPACING.sm,
  },
  swipeRightAction: {
    marginLeft: SPACING.sm,
    backgroundColor: OLED.dangerSoft,
    borderColor: OLED.dangerBorder,
  },
  swipeActionText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  card: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  burnCard: {
    backgroundColor: 'rgba(28, 22, 14, 0.84)',
    borderColor: OLED.warningBorder,
  },
  burnTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  burnBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADII.pill,
    backgroundColor: OLED.warningSoft,
    borderWidth: 1,
    borderColor: OLED.warningBorder,
  },
  burnBadgeText: {
    color: OLED.warning,
    fontSize: 11.5,
    fontWeight: '700',
  },
  burnDesc: {
    color: OLED.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  burnActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: 2,
  },
  burnCopyBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: OLED.warning,
    paddingVertical: 11,
    borderRadius: RADII.md,
  },
  burnCopyBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '700',
  },
  burnDeleteBtn: {
    width: 42,
    height: 42,
    borderRadius: RADII.md,
    backgroundColor: OLED.dangerSoft,
    borderWidth: 1,
    borderColor: OLED.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  metaLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  metaRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  selectRing: {
    width: 22,
    height: 22,
    borderRadius: RADII.pill,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.32)',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  neutralBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    maxWidth: 200,
  },
  neutralBadgeText: {
    color: OLED.textSecondary,
    fontSize: 11,
    fontWeight: '600',
  },
  pendingDot: {
    width: 7,
    height: 7,
    borderRadius: RADII.pill,
    backgroundColor: OLED.warning,
  },
  timeText: {
    color: OLED.textTertiary,
    fontSize: 11.5,
    fontWeight: '500',
  },
  titleText: {
    color: OLED.textPrimary,
    fontSize: 15.5,
    fontWeight: '700',
    letterSpacing: -0.1,
  },
  bodyPrimary: {
    color: OLED.textPrimary,
    fontSize: 14.5,
    lineHeight: 21,
  },
  bodySecondary: {
    color: OLED.textSecondary,
    fontSize: 13,
    lineHeight: 18,
  },
  errorText: {
    color: OLED.danger,
    fontSize: 13,
  },
  otpSection: {
    gap: SPACING.sm,
  },
  otpPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: RADII.md,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: SPACING.md,
  },
  otpCodeText: {
    fontFamily: FONTS.mono,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 2,
  },
  otpCopyBadge: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADII.pill,
  },
  otpCopyBadgeText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '700',
  },
  urlSection: {
    gap: SPACING.sm,
  },
  urlText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
  },
  urlActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  colorSwatch: {
    width: 44,
    height: 44,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  colorInfo: {
    flex: 1,
    gap: 2,
  },
  colorHexText: {
    color: OLED.textPrimary,
    fontFamily: FONTS.mono,
    fontSize: 16,
    fontWeight: '700',
  },
  imageSection: {
    gap: SPACING.sm,
  },
  thumbFrame: {
    width: '100%',
    height: 176,
    borderRadius: RADII.md,
    overflow: 'hidden',
    backgroundColor: 'rgba(8, 8, 14, 0.9)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  thumbPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  thumbPlaceholderText: {
    color: OLED.textTertiary,
    fontSize: 12.5,
  },
  imageQuickRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  quickPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADII.pill,
    borderWidth: 1,
  },
  quickPillText: {
    fontSize: 12.5,
    fontWeight: '700',
  },
  quickPillNeutral: {
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderColor: OLED.subtleBorder,
  },
  quickPillNeutralText: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
  },
  tagText: {
    color: OLED.textSecondary,
    fontSize: 11.5,
    fontWeight: '500',
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 2,
    paddingTop: SPACING.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: OLED.subtleBorder,
  },
  tapHint: {
    color: OLED.textTertiary,
    fontSize: 11.5,
  },
  iconActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconBtn: {
    padding: 4,
  },
});
