import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBike } from '@/store/bike';
import { radius, space, useTheme } from '@/theme';
import { Button, Icon, Logo, Text, TextField, type IconName } from '@/ui';

const POINTS: { icon: IconName; title: string; body: string }[] = [
  { icon: 'speedometer', title: 'Every km, measured', body: 'Your phone measures each ride, even with a broken odometer.' },
  { icon: 'water', title: 'Every litre, counted', body: 'See what each ride costs. When the bike is shared, petrol is charged to whoever used it.' },
  { icon: 'people', title: 'Solo or shared', body: 'Ride alone, or invite a partner. Rides taken together are split 50/50.' },
];

export default function Welcome() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.trim();

  const go = async () => {
    if (clean.length < 2) return;
    setBusy(true);
    setError(null);
    try {
      await useBike.getState().signUp(clean);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[styles.page, { paddingTop: insets.top + space.xxxl, paddingBottom: insets.bottom + space.xl }]} keyboardShouldPersistTaps="handled">
        <View style={{ gap: space.md }}>
          <View style={[styles.logo, { backgroundColor: '#1F7A4D' }]}>
            <Logo size={64} glyph={0.95} />
          </View>
          <Text variant="display">SplitRide</Text>
          <Text variant="title3" tone="secondary">Track your bike rides and petrol. Ride solo, or split the fuel fairly with a partner.</Text>
        </View>

        <View style={{ gap: space.lg }}>
          {POINTS.map((p) => (
            <View key={p.title} style={styles.point}>
              <View style={[styles.pointIcon, { backgroundColor: colors.brandSoft }]}>
                <Icon name={p.icon} size={20} color={colors.brand} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="headline">{p.title}</Text>
                <Text variant="subhead" tone="secondary">{p.body}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={{ gap: space.md, marginTop: 'auto' }}>
          <TextField
            label="Your name"
            placeholder="e.g. Uday"
            value={name}
            onChangeText={setName}
            autoCapitalize="words"
            maxLength={40}
            returnKeyType="go"
            onSubmitEditing={go}
            error={error ?? undefined}
            hint="If you share the bike, your partner sees this name."
          />
          <Button label="Continue" onPress={go} disabled={clean.length < 2} loading={busy} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, paddingHorizontal: space.xl, gap: space.xxl },
  logo: { width: 64, height: 64, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center' },
  point: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
  pointIcon: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
});
