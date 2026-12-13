import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { notify } from '@/lib/confirm';
import { pickAvatar } from '@/lib/files';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatKm, formatRupees } from '@/domain/format';
import { monthReport, monthStart } from '@/domain/report';
import { useBikeView, useNow } from '@/hooks/useBikeView';
import { useBike } from '@/store/bike';
import { space, useTheme } from '@/theme';
import { Avatar, Card, Icon, IconTile, ListRow, ListSection, NavBar, Text } from '@/ui';
import { daysUntil, expiryText } from '@/domain/docs';
import { careStatus, CARE_ITEMS } from '@/domain/care';
import { useCare, useNotes, usePrefs } from '@/store/extras';
import { useLiveLinks } from '@/store/share';

/** You, your bike's papers and records, and the monthly report. Opened from the avatar on Home. */
export default function Profile() {
  const { colors } = useTheme();
  const liveLinks = useLiveLinks((s) => s.links);
  const insets = useSafeAreaInsets();
  const { me, meId, mate, hasPartner, bike, ownerId, rides, purchases, expenses, odometer, places, documents, costByRide } = useBikeView();
  const now = useNow(60_000);

  useEffect(() => {
    useBike.getState().loadDocuments().catch(() => undefined);
    useCare.getState().load().catch(() => undefined);
    useNotes.getState().load().catch(() => undefined);
  }, []);
  const careLog = useCare((s) => s.log);
  const careKm = usePrefs((s) => s.careKm);
  const notes = useNotes((s) => s.notes);
  const openNotes = notes.filter((n) => !n.doneAt);
  const care = useMemo(() => careStatus(CARE_ITEMS, careKm, careLog.map((l) => ({ item: l.item, at: l.at })), rides), [careKm, careLog, rides]);
  const careDue = care.filter((c) => c.state === 'due');
  const careNext = care.filter((c) => c.kmSince !== null).sort((a, b) => (a.interval - (a.kmSince ?? 0)) - (b.interval - (b.kmSince ?? 0)))[0];

  const start = monthStart(now);
  const month = useMemo(
    () => monthReport(start, [me.id, mate.id], rides, purchases, expenses, costByRide),
    [start, me.id, mate.id, rides, purchases, expenses, costByRide],
  );
  const monthExpenses = month.expenses;
  const lastOdo = useMemo(() => [...odometer].sort((a, b) => b.at - a.at)[0], [odometer]);
  const soonest = useMemo(() => documents
    .filter((d) => d.expiresOn)
    .map((d) => ({ d, days: daysUntil(d.expiresOn!, now) }))
    .sort((a, b) => a.days - b.days)[0], [documents, now]);
  const docWarn = soonest && soonest.days <= 30;

  // Optional profile photo, seen by both riders of the bike.
  const [saving, setSaving] = useState(false);
  const savePhoto = async (choose: boolean) => {
    try {
      const file = choose ? await pickAvatar() : null;
      if (choose && !file) return;
      setSaving(true);
      await useBike.getState().setPhoto(file);
    } catch (e) {
      notify('Could not update the photo', e instanceof Error ? e.message : 'Try again.');
    }
    setSaving(false);
  };
  const editPhoto = () => {
    if (!me.photo || Platform.OS === 'web') { savePhoto(true); return; }
    Alert.alert('Profile photo', `${hasPartner ? mate.name : 'Your partner'} sees it too.`, [
      { text: 'Choose a new photo', onPress: () => savePhoto(true) },
      { text: 'Remove photo', style: 'destructive', onPress: () => savePhoto(false) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="" back="Home" />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <Pressable
            onPress={editPhoto}
            disabled={saving}
            accessibilityRole="button"
            accessibilityLabel={me.photo ? 'Change profile photo' : 'Add a profile photo'}
            style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
          >
            <Avatar initial={me.initial} photo={me.photo} color={colors.rider.me} size={84} />
            {saving && <View style={[styles.photoBusy]}><ActivityIndicator color="#FFFFFF" /></View>}
            <View style={[styles.camera, { backgroundColor: colors.surface, borderColor: colors.background }]}>
              <Icon name="camera" size={14} color={colors.text} />
            </View>
          </Pressable>
          <Text variant="title1">{me.name}</Text>
          <Text variant="subhead" tone="secondary">
            {ownerId === meId ? 'Owner' : 'Rider'} · {bike.name}{hasPartner ? ` · with ${mate.name}` : ''}
          </Text>
        </View>

        <Card onPress={() => router.push('/report')} style={{ gap: space.md }}>
          <View style={styles.between}>
            <Text variant="subhead" tone="secondary">{new Date(start).toLocaleDateString('en-IN', { month: 'long' })} so far</Text>
            <View style={styles.link}>
              <Text variant="subhead" tone="brand">Report</Text>
              <Icon name="chevron-forward" size={14} color={colors.brand} />
            </View>
          </View>
          <View style={styles.stats}>
            <Stat value={`${formatKm(month.people[me.id]?.km ?? 0)}`} unit="km" label="You rode" />
            <View style={[styles.rule, { backgroundColor: colors.separator }]} />
            <Stat value={formatRupees(month.people[me.id]?.total ?? 0)} label="Your share" />
            <View style={[styles.rule, { backgroundColor: colors.separator }]} />
            <Stat value={`${month.rides}`} label="Bike rides" />
          </View>
        </Card>

        <ListSection title="Your bike">
          <ListRow
            leading={<IconTile icon="radio" color={colors.brand} />}
            title="Auto live share"
            subtitle={liveLinks.length ? `${liveLinks.filter((l) => !l.paused).map((l) => l.name).join(', ') || 'All paused'} · sees every ride` : 'Someone sees every ride live, no tap needed'}
            chevron
            onPress={() => router.push('/live-links')}
          />
          <ListRow
            leading={<IconTile icon="map" color={colors.brand} />}
            title="Explore map"
            subtitle="Every road you've ridden"
            chevron
            onPress={() => router.push('/explore')}
          />
          <ListRow
            leading={<IconTile icon="construct" color={careDue.length ? colors.danger : colors.rider.together} />}
            title="Bike care"
            subtitle={careDue.length ? `${careDue.map((c) => c.item.label).slice(0, 2).join(', ')} due` : careNext ? `${careNext.item.label} in ${Math.max(0, Math.round(careNext.interval - (careNext.kmSince ?? 0)))} km` : 'Chain oil, engine oil, brakes by km'}
            chevron
            onPress={() => router.push('/care')}
          />
          <ListRow
            leading={<IconTile icon="warning" color={openNotes.length ? colors.warning : colors.textTertiary} />}
            title="Bike problems"
            subtitle={openNotes.length ? openNotes[0].body : 'Nothing noted'}
            value={openNotes.length ? `${openNotes.length}` : undefined}
            chevron
            onPress={() => router.push('/notes')}
          />
          <ListRow
            leading={<IconTile icon="receipt" color={colors.hand} />}
            title="Challan check"
            subtitle={bike.plate ? `${bike.plate} · on eChallan (Parivahan)` : 'Add the number plate first'}
            chevron
            onPress={() => router.push('/challan')}
            last
          />
        </ListSection>

        <ListSection title="Bike records">
          <ListRow
            leading={<IconTile icon="document-text" color={docWarn ? colors.warning : colors.rider.together} />}
            title="Documents"
            subtitle={soonest ? `${soonest.d.title}: ${expiryText(soonest.days)}` : documents.length ? `${documents.length} saved · open offline` : 'Plate, licence, RC, insurance'}
            chevron
            onPress={() => router.push('/documents')}
          />
          <ListRow
            leading={<IconTile icon="wallet" color={colors.hand} />}
            title="Other expenses"
            subtitle={expenses.length ? `${formatRupees(monthExpenses)} this month` : 'Service, puncture, wash…'}
            chevron
            onPress={() => router.push('/expenses')}
          />
          <ListRow
            leading={<IconTile icon="speedometer" color={colors.inverse} />}
            title="Odometer check"
            subtitle={lastOdo ? `${lastOdo.km.toLocaleString('en-IN', { maximumFractionDigits: 1 })} km on ${new Date(lastOdo.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'Compare the meter with the app'}
            chevron
            onPress={() => router.push('/odometer')}
          />
          <ListRow
            leading={<IconTile icon="location" color={colors.brand} />}
            title="Places"
            subtitle={places.length ? places.map((p) => p.name).slice(0, 3).join(', ') : 'Name spots like Flat or College'}
            chevron
            onPress={() => router.push('/places')}
            last
          />
        </ListSection>

        <ListSection>
          <ListRow leading={<IconTile icon="time" color={colors.textSecondary} />} title="Change history" chevron onPress={() => router.push('/activity')} />
          <ListRow leading={<IconTile icon="settings" color={colors.textSecondary} />} title="Settings" subtitle="Riders, mileage, tracking, export" chevron onPress={() => router.push('/settings')} last />
        </ListSection>
      </ScrollView>
    </View>
  );
}

function Stat({ value, unit, label }: { value: string; unit?: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Text variant="title2" numeric>{value}</Text>
        {unit ? <Text variant="footnote" tone="secondary">{unit}</Text> : null}
      </View>
      <Text variant="caption" tone="secondary">{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  camera: { position: 'absolute', right: -2, bottom: -2, width: 30, height: 30, borderRadius: 15, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
  photoBusy: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, borderRadius: 42, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  page: { paddingHorizontal: space.lg, gap: space.lg },
  hero: { alignItems: 'center', gap: space.xxs, paddingTop: space.xs, paddingBottom: space.xs },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  stats: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  rule: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch' },
});
