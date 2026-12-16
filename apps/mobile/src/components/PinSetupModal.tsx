import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { GlassModalSheet } from '@/components/GlassModalSheet';
import { setPin, validatePinFormat } from '@/services/security/pin';
import { FONTS, OLED, RADII, SPACING } from '@/theme/tokens';

export interface PinSetupModalProps {
  visible: boolean;
  openedSession: number;
  accentColor: string;
  accentBorder: string;
  onClose: () => void;
  onSaved: () => void;
}

export function PinSetupModal({
  visible,
  openedSession,
  accentColor,
  accentBorder,
  onClose,
  onSaved,
}: PinSetupModalProps) {
  const [step, setStep] = useState<'enter' | 'confirm'>('enter');
  const [firstPin, setFirstPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleClose = () => {
    setStep('enter');
    setFirstPin('');
    setConfirmPin('');
    setError(null);
    onClose();
  };

  const handleNext = () => {
    if (!validatePinFormat(firstPin)) {
      setError('Enter 4 to 8 digits.');
      return;
    }
    setError(null);
    setStep('confirm');
  };

  const handleConfirm = async () => {
    if (confirmPin !== firstPin) {
      setError('PINs do not match. Try again.');
      setConfirmPin('');
      return;
    }
    setSaving(true);
    try {
      await setPin(firstPin);
      setStep('enter');
      setFirstPin('');
      setConfirmPin('');
      setError(null);
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save PIN');
    } finally {
      setSaving(false);
    }
  };

  return (
    <GlassModalSheet
      visible={visible}
      openedSession={openedSession}
      title={step === 'enter' ? 'Set Fallback PIN' : 'Confirm PIN'}
      subtitle="Stored as a salted SHA-256 hash inside iOS Keychain."
      accentBorder={accentBorder}
      onClose={handleClose}
    >
      <View style={styles.body}>
        <Text style={styles.label}>
          {step === 'enter' ? 'Choose a 4–8 digit PIN' : 'Re-enter your PIN'}
        </Text>
        <TextInput
          value={step === 'enter' ? firstPin : confirmPin}
          onChangeText={(txt) => {
            const digitsOnly = txt.replace(/\D/g, '').slice(0, 8);
            setError(null);
            if (step === 'enter') setFirstPin(digitsOnly);
            else setConfirmPin(digitsOnly);
          }}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={8}
          placeholder="••••"
          placeholderTextColor={OLED.textTertiary}
          autoFocus
          style={[styles.input, { borderColor: accentBorder }]}
        />

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <View style={styles.actions}>
          {step === 'confirm' ? (
            <Pressable
              onPress={() => {
                setStep('enter');
                setConfirmPin('');
                setError(null);
              }}
              style={styles.secondaryBtn}
            >
              <Text style={styles.secondaryText}>Back</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={step === 'enter' ? handleNext : () => void handleConfirm()}
            disabled={saving}
            style={({ pressed }) => [
              styles.primaryBtn,
              {
                backgroundColor: accentColor,
                opacity: pressed || saving ? 0.8 : 1,
              },
            ]}
          >
            <Text style={styles.primaryText}>
              {step === 'enter' ? 'Continue' : saving ? 'Saving…' : 'Save PIN'}
            </Text>
          </Pressable>
        </View>
      </View>
    </GlassModalSheet>
  );
}

const styles = StyleSheet.create({
  body: {
    gap: SPACING.md,
  },
  label: {
    color: OLED.textSecondary,
    fontSize: 13.5,
  },
  input: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.lg,
    paddingVertical: 14,
    color: OLED.textPrimary,
    fontSize: 22,
    letterSpacing: 8,
    textAlign: 'center',
    fontFamily: FONTS.mono,
  },
  error: {
    color: OLED.danger,
    fontSize: 13,
    fontWeight: '600',
  },
  actions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: RADII.md,
    backgroundColor: 'rgba(255, 255, 255, 0.07)',
    borderWidth: 1,
    borderColor: OLED.subtleBorder,
    alignItems: 'center',
  },
  secondaryText: {
    color: OLED.textPrimary,
    fontSize: 14.5,
    fontWeight: '600',
  },
  primaryBtn: {
    flex: 2,
    paddingVertical: 13,
    borderRadius: RADII.md,
    alignItems: 'center',
  },
  primaryText: {
    color: '#000000',
    fontSize: 14.5,
    fontWeight: '700',
  },
});
