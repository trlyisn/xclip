import React, { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { LocalClip } from '@xclip/shared';
import { GlassModalSheet } from '@/components/GlassModalSheet';
import { normalizeTagInput } from '@/utils/format';
import { OLED, RADII, SPACING } from '@/theme/tokens';

export interface ClipEditModalProps {
  visible: boolean;
  openedSession: number;
  clip: LocalClip;
  accentColor: string;
  accentBorder: string;
  onClose: () => void;
  onSave: (patch: {
    text?: string;
    title?: string;
    tags: string[];
    pinned: boolean;
  }) => Promise<void>;
}

/**
 * Key this component by `${clip.id}_${openedSession}` at call site so
 * state initializes cleanly without calling setState inside useEffect.
 */
export function ClipEditModal({
  visible,
  openedSession,
  clip,
  accentColor,
  accentBorder,
  onClose,
  onSave,
}: ClipEditModalProps) {
  const [text, setText] = useState(clip.payload?.text ?? '');
  const [title, setTitle] = useState(clip.payload?.title ?? '');
  const [tagsRaw, setTagsRaw] = useState((clip.payload?.tags ?? []).join(' '));
  const [pinned, setPinned] = useState(clip.pinned);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (clip.kind === 'text' && !text.trim()) {
      setError('Clip text cannot be empty.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        text: clip.kind === 'text' ? text : undefined,
        title: title.trim() || undefined,
        tags: normalizeTagInput(tagsRaw),
        pinned,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update clip');
    } finally {
      setSaving(false);
    }
  };

  return (
    <GlassModalSheet
      visible={visible}
      openedSession={openedSession}
      title="Edit Snippet"
      subtitle="Changes re-encrypt locally before syncing."
      accentBorder={accentBorder}
      onClose={onClose}
    >
      <View style={styles.form}>
        <Text style={styles.label}>Title</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="Optional snippet title"
          placeholderTextColor={OLED.textTertiary}
          style={styles.input}
        />

        <Text style={styles.label}>Tags</Text>
        <TextInput
          value={tagsRaw}
          onChangeText={setTagsRaw}
          placeholder="e.g. work, wifi, prod"
          placeholderTextColor={OLED.textTertiary}
          autoCapitalize="none"
          style={styles.input}
        />

        {clip.kind === 'text' ? (
          <>
            <Text style={styles.label}>Content</Text>
            <TextInput
              value={text}
              onChangeText={(v) => {
                setText(v);
                setError(null);
              }}
              multiline
              textAlignVertical="top"
              style={styles.textArea}
            />
          </>
        ) : null}

        {!clip.burnAfterCopy ? (
          <View style={styles.switchRow}>
            <View style={styles.switchCopy}>
              <Text style={styles.switchTitle}>Pinned in Vault</Text>
              <Text style={styles.switchSub}>Exempt from retention auto-expiry</Text>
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
          disabled={saving}
          style={({ pressed }) => [
            styles.saveBtn,
            { backgroundColor: accentColor, opacity: pressed || saving ? 0.8 : 1 },
          ]}
        >
          <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save Changes'}</Text>
        </Pressable>
      </View>
    </GlassModalSheet>
  );
}

const styles = StyleSheet.create({
  form: {
    gap: SPACING.sm,
  },
  label: {
    color: OLED.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 4,
  },
  input: {
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
    color: OLED.textPrimary,
    fontSize: 14.5,
  },
  textArea: {
    minHeight: 110,
    maxHeight: 220,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    padding: SPACING.md,
    color: OLED.textPrimary,
    fontSize: 14.5,
    lineHeight: 20,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: SPACING.sm,
  },
  switchCopy: {
    flex: 1,
    paddingRight: SPACING.md,
  },
  switchTitle: {
    color: OLED.textPrimary,
    fontSize: 14.5,
    fontWeight: '600',
  },
  switchSub: {
    color: OLED.textSecondary,
    fontSize: 12,
    marginTop: 2,
  },
  error: {
    color: OLED.danger,
    fontSize: 13,
    fontWeight: '600',
  },
  saveBtn: {
    marginTop: SPACING.sm,
    paddingVertical: 14,
    borderRadius: RADII.md,
    alignItems: 'center',
  },
  saveText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '700',
  },
});
