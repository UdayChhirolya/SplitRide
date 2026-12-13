import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { ActivityIndicator, Image, Platform, Pressable, StyleSheet, Switch, View } from 'react-native';
import { formatRupees } from '@/domain/format';
import type { FuelReading } from '@/domain/scan';
import { notify } from '@/lib/confirm';
import type { PickedFile } from '@/lib/files';
import { scanFuel } from '@/lib/scan';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button } from './Button';
import { Icon } from './Icon';
import { Text } from './Text';

export type ScanPayer = 'split' | 'me' | 'mate';

/**
 * Optional shortcut on Add petrol: photograph the pump's meter or the bill,
 * check what was read, and say who paid. Typing by hand still works as before.
 */
export function ScanCard({ knownPrice, mateName, hasPartner, sample, onUse }: {
  knownPrice?: number; mateName: string; hasPartner: boolean; sample?: boolean;
  onUse: (r: FuelReading, payer: ScanPayer, photo: PickedFile | null) => void;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<{ reading: FuelReading; photo: PickedFile } | null>(null);
  const [keep, setKeep] = useState(true);

  const scan = async (from: 'camera' | 'library') => {
    setBusy(true);
    try {
      const s = await scanFuel(from, knownPrice, sample);
      if (!s) return;
      if (!s.reading) {
        notify('Couldn’t read the numbers', 'Try again closer, with the screen or bill filling the photo and no glare. Or type them in below.');
        return;
      }
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      setFound({ reading: s.reading, photo: s.photo });
    } catch (e) {
      notify('Could not scan', e instanceof Error ? e.message : 'Try again, or type the numbers in.');
    } finally {
      setBusy(false);
    }
  };

  const use = (payer: ScanPayer) => {
    if (!found) return;
    onUse(found.reading, payer, keep ? found.photo : null);
    setFound(null);
  };

  if (found) {
    const r = found.reading;
    return (
      <View style={[styles.card, { backgroundColor: colors.surface, gap: space.md }]}>
        <View style={styles.row}>
          <Image source={{ uri: found.photo.uri }} style={styles.thumb} resizeMode="cover" accessibilityIgnoresInvertColors />
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="footnote" tone="secondary">{r.sure ? 'Read from the photo' : 'Read from the photo · please check'}</Text>
            <Text variant="title2" numeric>{formatRupees(r.amount, true)}</Text>
            <Text variant="subhead" tone="secondary" numeric>{r.litres.toFixed(2)} L · {formatRupees(r.price, true)}/L</Text>
          </View>
          <Pressable onPress={() => setFound(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Discard scan">
            <Icon name="close-circle" size={22} color={colors.textTertiary} />
          </Pressable>
        </View>

        <View style={{ gap: space.xs }}>
          <Text variant="headline">{hasPartner ? 'How should it be split?' : 'Use these numbers?'}</Text>
          {hasPartner ? (
            <>
              <Button label="Split between both" icon="people" size="md" onPress={() => use('split')} />
              <View style={styles.row}>
                <Button label="I paid all" variant="secondary" size="md" style={{ flex: 1 }} onPress={() => use('me')} />
                <Button label={`${mateName} paid all`} variant="secondary" size="md" style={{ flex: 1 }} onPress={() => use('mate')} />
              </View>
            </>
          ) : (
            <Button label="Use these numbers" icon="checkmark" size="md" onPress={() => use('me')} />
          )}
        </View>

        <Pressable onPress={() => setKeep((k) => !k)} accessibilityRole="switch" accessibilityState={{ checked: keep }} style={styles.row}>
          <Text variant="subhead" style={{ flex: 1 }}>Keep the photo as proof</Text>
          <Switch value={keep} onValueChange={setKeep} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />
        </Pressable>
      </View>
    );
  }

  return (
    <View style={[styles.card, styles.row, { backgroundColor: colors.brandSoft }]}>
      <View style={[styles.icon, { backgroundColor: colors.surface }]}>
        {busy ? <ActivityIndicator color={colors.brand} /> : <Icon name="scan" size={20} color={colors.brand} />}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="headline">{busy ? 'Reading…' : 'Scan meter or bill'}</Text>
        <Text variant="footnote" tone="secondary">Fills in amount and litres. Optional.</Text>
      </View>
      <Pressable disabled={busy} onPress={() => scan('camera')} hitSlop={6} accessibilityRole="button" accessibilityLabel="Take a photo of the pump meter or bill" style={[styles.pill, { backgroundColor: colors.brand }]}>
        <Icon name="camera" size={17} color="#FFFFFF" />
      </Pressable>
      <Pressable disabled={busy} onPress={() => scan('library')} hitSlop={6} accessibilityRole="button" accessibilityLabel="Choose a photo of the pump meter or bill" style={[styles.pill, { backgroundColor: colors.surface }]}>
        <Icon name="images-outline" size={17} color={colors.brand} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.md, borderRadius: radius.lg },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pill: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  thumb: { width: 56, height: 72, borderRadius: radius.sm },
  big: { fontFamily: fonts.semibold },
});
