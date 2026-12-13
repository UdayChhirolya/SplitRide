import * as Location from 'expo-location';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useBikeView } from '@/hooks/useBikeView';
import { confirm, notify } from '@/lib/confirm';
import { useBike, type Place } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button, Card, Icon, IconTile, ListRow, ListSection, NavBar, RouteMap, Segmented, Text } from '@/ui';

type Size = '100' | '150' | '300';

/**
 * Named places (Flat, College…). A ride that starts or ends inside one is
 * labelled with its name automatically. Only the name and a circle are kept.
 */
export default function Places() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { places } = useBikeView();
  const [draft, setDraft] = useState<{ lat: number; lng: number } | null>(null);
  const [name, setName] = useState('');
  const [size, setSize] = useState<Size>('150');
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);

  const here = async () => {
    setLocating(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) { notify('Location is off', 'Allow location to save where you are now. You can also name places from a ride’s map.'); return; }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      setDraft({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      setName('');
    } catch {
      notify('Could not find you', 'Try again outdoors, or name the place from a ride’s map.');
    } finally {
      setLocating(false);
    }
  };

  const save = async () => {
    if (!draft || !name.trim()) return;
    setSaving(true);
    try {
      await useBike.getState().savePlace(name.trim(), draft.lat, draft.lng, Number(size));
      setDraft(null);
    } catch (e) {
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
    setSaving(false);
  };

  const remove = (p: Place) =>
    confirm(`Remove ${p.name}?`, 'Rides keep their route; they just lose this name.', 'Remove', () => {
      useBike.getState().deletePlace(p.id).catch((e) => notify('Could not remove', e instanceof Error ? e.message : 'Try again.'));
    });

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Places" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {draft ? (
          <Card style={{ gap: space.md }}>
            <RouteMap route={[{ ...draft, t: 0 }]} style={styles.map} padding={60} />
            <TextInput value={name} onChangeText={setName} autoFocus maxLength={30} placeholder="Name, e.g. Flat or College"
              placeholderTextColor={colors.textTertiary} onSubmitEditing={save} returnKeyType="done"
              style={[styles.text, { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text }]} />
            <View style={{ gap: space.xs }}>
              <Text variant="footnote" tone="secondary">How big</Text>
              <Segmented<Size> options={[{ value: '100', label: 'Building' }, { value: '150', label: 'Street' }, { value: '300', label: 'Campus' }]} value={size} onChange={setSize} />
            </View>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button label="Save place" size="md" style={{ flex: 1 }} disabled={!name.trim()} loading={saving} onPress={save} />
              <Button label="Cancel" size="md" variant="secondary" style={{ flex: 0.6 }} onPress={() => setDraft(null)} />
            </View>
          </Card>
        ) : (
          <Pressable onPress={here} disabled={locating} accessibilityRole="button" style={({ pressed }) => [styles.add, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && { opacity: 0.7 }]}>
            <View style={[styles.addIcon, { backgroundColor: colors.brandSoft }]}>
              {locating ? <ActivityIndicator size="small" color={colors.brand} /> : <Icon name="navigate" size={18} color={colors.brand} />}
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Save where I am now</Text>
              <Text variant="footnote" tone="secondary">Or open any ride and tap Name this place.</Text>
            </View>
          </Pressable>
        )}

        {places.length > 0 ? (
          <ListSection title="Saved" footer="Rides that start or end inside a place get its name, on both phones. Saving or removing one also renames rides from the last 90 days.">
            {places.map((p, i) => (
              <ListRow
                key={p.id}
                leading={<IconTile icon="location" color={colors.brand} />}
                title={p.name}
                subtitle={`Within ${p.radiusM} m`}
                last={i === places.length - 1}
                trailing={
                  <Pressable onPress={() => remove(p)} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${p.name}`}>
                    <Icon name="trash-outline" size={18} color={colors.textTertiary} />
                  </Pressable>
                }
              />
            ))}
          </ListSection>
        ) : !draft && (
          <Text variant="footnote" tone="secondary" align="center" style={{ paddingHorizontal: space.xl }}>
            Name the places you ride between most. Rides then read “Flat → College” instead of a time.
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.lg },
  map: { height: 160, borderRadius: radius.md, overflow: 'hidden' },
  text: { height: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.medium, fontSize: 17, outlineStyle: 'none' } as never,
  add: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  addIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
