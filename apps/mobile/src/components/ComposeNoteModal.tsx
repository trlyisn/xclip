import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { GlassModalSheet } from '@/components/GlassModalSheet';
import { normalizeTagInput } from '@/utils/format';
import { OLED, RADII, SPACING } from '@/theme/tokens';

export interface ComposeNoteModalProps {
  visible: boolean;
  openedSession: number;
  initialBurn?: boolean;
  accentColor: string;
  accentTint: string;
  accentBorder: string;
  onClose: () => void;
  onSubmit: (data: {
    text: string;
    title?: string;
    tags: string[];
    pinned: boolean;
    burnAfterCopy: boolean;
  }) => Promise<void>;
}

export function ComposeNoteModal({
  visible,
  openedSession,
  initialBurn = false,
  accentColor,
  accentTint,
  accentBorder,
  onClose,
  onSubmit,
}: ComposeNoteModalProps) {
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [pinned, setPinned] = useState(false);
  const [burnAfterCopy, setBurnAfterCopy] = useState(initialBurn);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    setError(null);
    onClose();
  };

  const handleSave = async () => {
    const trimmed = text.trim();
    if (!trimmed) {
      setError('Enter some text to encrypt and sync.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        text: trimmed,
        title: title.trim() || undefined,
        tags: normalizeTagInput(tagsRaw),
        pinned: burnAfterCopy ? false : pinned,
        burnAfterCopy,
      });
      setText('');
      setTitle('');
      setTagsRaw('');
      setPinned(false);
      setBurnAfterCopy(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save clip');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassModalSheet
      visible={visible}
      openedSession={openedSession}
      title={burnAfterCopy ? 'New Burn-After-Paste' : 'New Encrypted Clip'}
      subtitle={
        burnAfterCopy
          ? 'Sealed on server. Vanishes permanently after first copy (15m max TTL).'
          : 'Encrypted on device before leaving your iPhone.'
      }
      accentBorder={burnAfterCopy ? OLED.warningBorder : accentBorder}
      onClose={handleClose}
    >
      <View style={styles.form}>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(v);
            setError(null);
          }}
          placeholder="Paste or type secret, snippet, URL, or note…"
          placeholderTextColor={OLED.textTertiary}
          multiline
          textAlignVertical="top"
          autoFocus
          style={[styles.textArea, { borderColor: OLED.specularBorder }]}
        />

        {!burnAfterCopy ? (
          <>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder="Optional title (e.g. Prod API Token)"
              placeholderTextColor={OLED.textTertiary}
              style={styles.input}
            />
            <TextInput
              value={tagsRaw}
              onChangeText={setTagsRaw}
              placeholder="Tags (space or comma separated, e.g. work, ssh)"
              placeholderTextColor={OLED.textTertiary}
              autoCapitalize="none"
              style={styles.input}
            />
          </>
        ) : null}

        <View style={styles.toggleRow}>
          <View style={styles.toggleLabelGroup}>
            <Ionicons name="flame-outline" size={18} color={OLED.warning} />
            <View style={styles.toggleTextCol}>
              <Text style={styles.toggleTitle}>Burn after paste</Text>
              <Text style={styles.toggleSub}>
                One-time sealed delivery, auto-expires in 15 min
              </Text>
            </View>
          </View>
          <Switch
            value={burnAfterCopy}
            onValueChange={(next) => {
              setBurnAfterCopy(next);
              if (next) setPinned(false);
            }}
            trackColor={{ false: 'rgba(255,255,255,0.14)', true: OLED.warning }}
            thumbColor="#FFFFFF"
          />
        </View>

        {!burnAfterCopy ? (
          <View style={styles.toggleRow}>
            <View style={styles.toggleLabelGroup}>
              <Ionicons name="bookmark-outline" size={18} color={accentColor} />
              <View style={styles.toggleTextCol}>
                <Text style={styles.toggleTitle}>Pin to Vault</Text>
                <Text style={styles.toggleSub}>Never auto-expires from retention TTL</Text>
              </View>
            </View>
            <Switch
              value={pinned}
              onValueChange={setPinned}
              trackColor={{ false: 'rgba(255,255,255,0.14)', true: accentColor }}
              thumbColor="#FFFFFF"
            />
          </View>
        ) : null}

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          onPress={() => void handleSave()}
          disabled={submitting}
          style={({ pressed }) => [
            styles.submitBtn,
            {
              backgroundColor: burnAfterCopy ? OLED.warning : accentColor,
              opacity: pressed || submitting ? 0.8 : 1,
            },
          ]}
        >
          <Ionicons
            name={burnAfterCopy ? 'flame' : 'lock-closed'}
            size={16}
            color="#000000"
          />
          <Text style={styles.submitText}>
            {submitting
              ? 'Encrypting…'
              : burnAfterCopy
                ? 'Seal & Send'
                : 'Encrypt & Sync'}
          </Text>
        </Pressable>
      </View>
    </GlassModalSheet>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: SPACING.md,
  },
  textArea: {
    minHeight: 120,
    maxHeight: 220,
    borderRadius: RADII.md,
    borderWidth: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    padding: SPACING.md,
    color: OLED.textPrimary,
    fontSize: 15,
    lineHeight: 21,
  },
  input: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: 'rgba(255, 255, 255, 0.04)',
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
    color: OLED.textPrimary,
    fontSize: 14,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  toggleLabelGroup: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  toggleTextCol: {
    flex: 1,
  },
  toggleTitle: {
    color: OLED.textPrimary,
    fontSize: 14.5,
    fontWeight: '600',
  },
  toggleSub: {
    color: OLED.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  error: {
    color: OLED.danger,
    fontSize: 13,
    fontWeight: '600',
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingVertical: 14,
    borderRadius: RADII.md,
    marginTop: SPACING.xs,
  },
  submitText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '700',
  },
});
