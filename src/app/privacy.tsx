import { ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { POLICY, POLICY_INTRO, POLICY_UPDATED } from '@/domain/privacyPolicy';
import { radius, space, useTheme } from '@/theme';
import { NavBar, Text } from '@/ui';

/** The privacy policy, the same text as the web page linked from Google Play. */
export default function PrivacyScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Privacy policy" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} showsVerticalScrollIndicator={false}>
        <View style={{ gap: space.sm }}>
          <Text variant="caption" tone="tertiary">Updated {POLICY_UPDATED}</Text>
          <Text variant="body">{POLICY_INTRO}</Text>
        </View>
        {POLICY.map((s) => (
          <View key={s.title} style={[styles.card, { backgroundColor: colors.surface }]}>
            <Text variant="headline">{s.title}</Text>
            {s.body.map((p, i) => (
              <Text key={i} variant="subhead" tone="secondary" style={{ lineHeight: 21 }}>{p}</Text>
            ))}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.lg },
  card: { borderRadius: radius.lg, padding: space.lg, gap: space.sm },
});
