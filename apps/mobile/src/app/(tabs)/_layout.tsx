import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Redirect, Tabs } from 'expo-router';
import { AuroraBackground } from '@/components/AuroraBackground';
import { FloatingGlassTabBar } from '@/components/FloatingGlassTabBar';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useVaultStore } from '@/store/useVaultStore';
import { useAccent } from '@/theme/useAccent';
import { OLED } from '@/theme/tokens';

export default function TabsLayout() {
  const accent = useAccent();
  const auroraEnabled = useSettingsStore((s) => s.auroraEnabled);
  const hapticsEnabled = useSettingsStore((s) => s.hapticsEnabled);
  const vaultHydrated = useVaultStore((s) => s.hydrated);
  const paired = useVaultStore((s) => s.paired);

  if (vaultHydrated && !paired) {
    return <Redirect href="/pair" />;
  }

  return (
    <View style={styles.container}>
      <AuroraBackground
        enabled={auroraEnabled}
        primaryColor={accent.aurora[0]}
        secondaryColor={accent.aurora[1]}
        tertiaryColor={accent.aurora[2]}
      />

      <Tabs
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: 'transparent' },
        }}
        tabBar={(props) => (
          <FloatingGlassTabBar
            {...props}
            accentColor={accent.primary}
            accentTint={accent.tint}
            accentBorder={accent.border}
            hapticsEnabled={hapticsEnabled}
          />
        )}
      >
        <Tabs.Screen name="index" options={{ title: 'Stream' }} />
        <Tabs.Screen name="vault" options={{ title: 'Vault' }} />
        <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
      </Tabs>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: OLED.obsidian,
  },
});
