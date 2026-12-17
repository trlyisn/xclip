import React from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LiquidGlassSurface } from '@/components/LiquidGlassSurface';
import { isModalAllowed } from '@/services/security/modalGuard';
import { useSecurityUiStore } from '@/store/useSecurityUiStore';
import { computeModalSheetGeometry } from '@/utils/sheetLayout';
import { OLED, RADII, SPACING } from '@/theme/tokens';

export interface GlassModalSheetProps {
  visible: boolean;
  openedSession: number;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  accentBorder?: string;
  scrollable?: boolean;
  headerRight?: React.ReactNode;
}

/**
 * Universal Modal Guarded Frosted Sheet.
 * Automatically enforces: visible && !isLocked && openedSession === lockSessionId
 * and wraps content in GestureHandlerRootView for safe RNGH gestures on iOS.
 * Anchors flush to the bottom edge in portrait with proper flexShrink scroll sizing.
 */
export function GlassModalSheet({
  visible,
  openedSession,
  title,
  subtitle,
  onClose,
  children,
  accentBorder,
  scrollable = true,
  headerRight,
}: GlassModalSheetProps) {
  const isLocked = useSecurityUiStore((s) => s.isLocked);
  const lockSessionId = useSecurityUiStore((s) => s.lockSessionId);
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();

  const modalVisible = isModalAllowed({
    visible,
    isLocked,
    openedSession,
    lockSessionId,
  });

  const geo = computeModalSheetGeometry({
    width,
    height,
    insetBottom: insets.bottom,
  });

  return (
    <Modal
      visible={modalVisible}
      transparent
      animationType="fade"
      statusBarTranslucent
      supportedOrientations={[
        'portrait',
        'portrait-upside-down',
        'landscape',
        'landscape-left',
        'landscape-right',
      ]}
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[
            styles.sheetAnchor,
            geo.isLandscape ? styles.sheetAnchorLandscape : undefined,
          ]}
          pointerEvents="box-none"
        >
          <LiquidGlassSurface
            borderRadius={null}
            borderColor={accentBorder ?? OLED.specularBorder}
            tintColor="rgba(10, 10, 18, 0.86)"
            intensity={78}
            style={[
              styles.sheet,
              {
                maxHeight: geo.maxHeight,
                maxWidth: geo.maxWidth,
                borderTopLeftRadius: geo.borderTopLeftRadius,
                borderTopRightRadius: geo.borderTopRightRadius,
                borderBottomLeftRadius: geo.borderBottomLeftRadius,
                borderBottomRightRadius: geo.borderBottomRightRadius,
                borderBottomWidth: geo.isLandscape ? 1 : 0,
              },
            ]}
            contentStyle={styles.sheetInner}
          >
            <View style={styles.grabberRow}>
              <View style={styles.grabber} />
            </View>
            <View style={styles.header}>
              <View style={styles.headerText}>
                <Text style={styles.title} numberOfLines={1}>
                  {title}
                </Text>
                {subtitle ? (
                  <Text style={styles.subtitle} numberOfLines={2}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
              <View style={styles.headerActions}>
                {headerRight}
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  hitSlop={10}
                  style={({ pressed }) => [
                    styles.closeBtn,
                    { opacity: pressed ? 0.65 : 1 },
                  ]}
                >
                  <Ionicons name="close" size={18} color={OLED.textPrimary} />
                </Pressable>
              </View>
            </View>

            {scrollable ? (
              <ScrollView
                style={styles.scrollView}
                bounces
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator
                contentContainerStyle={[
                  styles.scrollContent,
                  { paddingBottom: geo.scrollPaddingBottom },
                ]}
              >
                {children}
              </ScrollView>
            ) : (
              <View
                style={[
                  styles.staticContent,
                  { paddingBottom: geo.scrollPaddingBottom },
                ]}
              >
                {children}
              </View>
            )}
          </LiquidGlassSurface>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0, 0, 0, 0.78)',
  },
  sheetAnchor: {
    width: '100%',
    alignItems: 'center',
    paddingHorizontal: 0,
    marginBottom: 0,
  },
  sheetAnchorLandscape: {
    justifyContent: 'center',
    flex: 1,
    paddingHorizontal: SPACING.md,
  },
  sheet: {
    width: '100%',
    flexShrink: 1,
  },
  sheetInner: {
    width: '100%',
    maxHeight: '100%',
    flexShrink: 1,
  },
  grabberRow: {
    alignItems: 'center',
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
  },
  grabber: {
    width: 38,
    height: 4,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: OLED.subtleBorder,
    gap: SPACING.md,
  },
  headerText: {
    flex: 1,
  },
  title: {
    color: OLED.textPrimary,
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  subtitle: {
    color: OLED.textSecondary,
    fontSize: 13,
    marginTop: 2,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: RADII.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollView: {
    flexShrink: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
    gap: SPACING.md,
  },
  staticContent: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.lg,
  },
});
