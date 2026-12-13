import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, PixelRatio, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import { averageKmh, formatDuration, formatKmPrecise, formatLitres, formatRupees } from '@/domain/format';
import { haversineM } from '@/domain/geo';
import { ghostRace } from '@/domain/ghost';
import { smoothScore } from '@/domain/smooth';
import { rideTitles } from '@/domain/storyMeta';
import { topSpeedKmh } from '@/domain/speed';
import { useBikeView } from '@/hooks/useBikeView';
import { useRideRoute } from '@/hooks/useRideRoute';
import { fonts, radius, space, useTheme } from '@/theme';
import { Icon, ROUTE_COLORS, ShareBar, STORY_TEMPLATES, StoryCanvas, Text, type StorySpec, type StoryStat, type StoryTemplate } from '@/ui';

type StatKey = 'time' | 'avg' | 'top' | 'smooth' | 'ghost' | 'cost' | 'petrol' | 'trip';
const STAT_LABEL: Record<StatKey, string> = { time: 'Time', avg: 'Avg speed', top: 'Top speed', smooth: 'Smooth score', ghost: 'Ghost race', cost: 'Petrol cost', petrol: 'Petrol', trip: 'From → To' };

const dayPart = (ts: number) => {
  const h = new Date(ts).getHours();
  return h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night';
};

/** Make a 9:16 ride story: pick a look, a route colour, what to show, then share. */
export default function RideStory() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const { rides, meId, costByRide } = useBikeView();
  const ride = rides.find((r) => r.id === id);
  const { route, loading } = useRideRoute(ride);

  const [template, setTemplate] = useState<StoryTemplate>('night');
  const [routeColor, setRouteColor] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [bike, setBike] = useState(true);
  const [ribbon, setRibbon] = useState(true);
  const [picked, setPicked] = useState<StatKey[] | null>(null);
  const [copied, setCopied] = useState(false);
  const exportRef = useRef<React.ComponentRef<typeof View>>(null);

  const smooth = useMemo(() => smoothScore(route), [route]);
  const ghost = useMemo(() => (ride ? ghostRace(ride, rides, meId) : null), [ride, rides, meId]);
  const top = useMemo(() => topSpeedKmh(route), [route]);
  // Speed over the ride in ~40 slices, for the ribbon.
  const speeds = useMemo(() => {
    if (route.length < 10) return null;
    const n = 40, t0 = route[0].t, span = Math.max(1, route[route.length - 1].t - t0);
    const sum = new Array<number>(n).fill(0), cnt = new Array<number>(n).fill(0);
    for (let i = 1; i < route.length; i++) {
      const dt = route[i].t - route[i - 1].t;
      if (dt <= 0) continue;
      const v = (haversineM(route[i - 1], route[i]) / dt) * 3600;
      if (v > 160) continue;
      const b = Math.min(n - 1, Math.floor(((route[i].t - t0) / span) * n));
      sum[b] += v; cnt[b]++;
    }
    return sum.map((s, i) => (cnt[i] ? s / cnt[i] : 0));
  }, [route]);

  if (!ride) {
    return (
      <View style={[styles.empty, { backgroundColor: colors.background }]}>
        <Text variant="title3">Ride not found</Text>
        <Pressable onPress={() => router.back()}><Text variant="callout" tone="brand">Back</Text></Pressable>
      </View>
    );
  }

  const ms = ride.endedAt - ride.startedAt;
  const avg = averageKmh(ride.distanceKm, ms);
  const cost = costByRide.get(ride.id);
  const available: StatKey[] = (['time', 'avg', 'top', 'smooth', 'ghost', 'cost', 'petrol', 'trip'] as StatKey[]).filter((k) =>
    k === 'top' ? !!top : k === 'avg' ? !!avg : k === 'smooth' ? !!smooth : k === 'ghost' ? !!ghost : k === 'cost' ? cost != null : k === 'trip' ? !!(ride.from && ride.to) : true);
  const chosen = (picked ?? available.filter((k) => ['time', 'avg', 'top', 'smooth'].includes(k)).slice(0, 4)).filter((k) => available.includes(k));

  const value = (k: StatKey): StoryStat => {
    switch (k) {
      case 'time': return { key: k, label: STAT_LABEL[k], value: formatDuration(ms).replace(' min', 'm').replace(' h ', 'h ').replace(' s', 's') };
      case 'avg': return { key: k, label: STAT_LABEL[k], value: `${Math.round(avg ?? 0)}`, unit: 'km/h' };
      case 'top': return { key: k, label: STAT_LABEL[k], value: `${Math.round(top ?? 0)}`, unit: 'km/h' };
      case 'smooth': return { key: k, label: 'Smooth', value: `${smooth?.score ?? 0}`, unit: '/100' };
      case 'ghost': return { key: k, label: 'vs my best', value: ghost ? `${ghost.diffMs <= 0 ? '−' : '+'}${formatDuration(Math.abs(ghost.diffMs)).replace(' min', 'm').replace(' s', 's')}` : '—' };
      case 'cost': return { key: k, label: STAT_LABEL[k], value: formatRupees(cost ?? 0) };
      case 'petrol': return { key: k, label: STAT_LABEL[k], value: formatLitres(ride.distanceKm / ride.kmPerLitre), unit: 'L' };
      case 'trip': return { key: k, label: 'Route', value: `${ride.from} → ${ride.to}` };
    }
  };

  const titles = rideTitles(ride, { avgKmh: avg, smooth: smooth?.score });
  const tpl = STORY_TEMPLATES.find((t) => t.id === template)!;
  const spec: StorySpec = {
    template,
    routeColor: routeColor ?? tpl.route,
    title: title ?? titles[0],
    kicker: new Date(ride.startedAt).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ' ·') + ` · ${dayPart(ride.startedAt)}`,
    km: formatKmPrecise(ride.distanceKm).replace(/\.?0+$/, '') || '0',
    stats: chosen.map(value),
    route,
    photo,
    bike,
    speeds: ribbon ? speeds : null,
  };

  // The preview fits the screen. The export is drawn at 2160 × 3840 and saved at
  // 1440 × 2560: drawing big and scaling down keeps text and lines razor sharp,
  // even after Instagram and WhatsApp compress it.
  const previewW = Math.min(screenW - space.lg * 2, (screenH * 0.66 * 9) / 16);
  const exportW = 2160 / PixelRatio.get();
  const tap = () => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined); };

  const pickTemplate = async (t: StoryTemplate) => {
    tap();
    setTemplate(t);
    setRouteColor(null);
    if (t === 'photo' && !photo) await choosePhoto();
  };
  const choosePhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [9, 16] });
    if (!res.canceled && res.assets[0]) { setPhoto(res.assets[0].uri); setTemplate('photo'); }
  };
  const toggle = (k: StatKey) => {
    tap();
    const cur = chosen;
    setPicked(cur.includes(k) ? cur.filter((x) => x !== k) : cur.length >= 4 ? [...cur.slice(1), k] : [...cur, k]);
  };

  // Draws the full-size copy and returns the saved file.
  const makeImage = async () => {
    // Map tiles need a moment to arrive in the hidden full-size copy.
    if (template === 'map') await new Promise((r) => setTimeout(r, 900));
    return captureRef(exportRef as never, { format: 'png', quality: 1, result: 'tmpfile', width: 1440, height: 2560 });
  };
  // A ready caption for Instagram or WhatsApp: copy, then paste under the story.
  const copyText = async () => {
    const lines = [spec.title, `${formatKmPrecise(ride.distanceKm)} km · ${formatDuration(ms)}${avg ? ` · ${Math.round(avg)} km/h avg` : ''}`, smooth ? `Smooth score ${smooth.score}/100` : null, '', 'SplitRide'].filter((l) => l !== null);
    await Clipboard.setStringAsync(lines.join('\n')).catch(() => undefined);
    if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };


  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close" style={[styles.round, { backgroundColor: colors.fill }]}>
          <Icon name="close" size={18} color={colors.textSecondary} />
        </Pressable>
        <Text variant="headline">Ride story</Text>
        <Pressable onPress={copyText} hitSlop={12} accessibilityRole="button" accessibilityLabel={copied ? 'Caption copied' : 'Copy caption'}
          style={[styles.copy, { backgroundColor: copied ? colors.brandSoft : colors.fill }]}>
          <Icon name={copied ? 'checkmark' : 'copy-outline'} size={15} color={copied ? colors.brand : colors.textSecondary} />
          <Text variant="caption" color={copied ? colors.brand : colors.textSecondary} style={{ fontFamily: fonts.semibold }}>{copied ? 'Copied' : 'Caption'}</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 100, gap: space.lg }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.previewWrap}>
          {template === 'sticker' && <Checker w={previewW} h={(previewW * 16) / 9} />}
          <Animated.View key={template} entering={FadeIn.duration(220)} style={[styles.preview, { borderColor: colors.separator }]}>
            {loading ? <View style={{ width: previewW, height: (previewW * 16) / 9, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.brand} /></View>
              : <StoryCanvas spec={spec} width={previewW} />}
          </Animated.View>
          {template === 'sticker' && <Text variant="caption" tone="secondary" align="center">See-through background: put it on your own photo in Instagram.</Text>}
        </View>

        <Section title="Look">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
            {STORY_TEMPLATES.map((t) => {
              const on = t.id === template;
              return (
                <Pressable key={t.id} onPress={() => pickTemplate(t.id)} accessibilityRole="button" accessibilityState={{ selected: on }} style={styles.tplItem}>
                  <View style={[styles.tplSwatch, { borderColor: on ? colors.brand : 'transparent' }]}>
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: t.swatch[0], borderRadius: 12 }]} />
                    <View style={[styles.tplHalf, { backgroundColor: t.swatch[1] }]} />
                    <Icon name={t.id === 'photo' ? 'image' : t.id === 'map' ? 'map' : t.id === 'sticker' ? 'layers' : 'analytics'} size={18} color={t.id === 'paper' || t.id === 'map' || t.id === 'sticker' ? '#1F7A4D' : '#FFFFFF'} />
                  </View>
                  <Text variant="caption" tone={on ? 'brand' : 'secondary'} style={on ? { fontFamily: fonts.semibold } : undefined}>{t.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {template === 'photo' && (
            <Pressable onPress={choosePhoto} accessibilityRole="button" style={[styles.link, { marginHorizontal: space.lg }]}>
              <Icon name="images-outline" size={16} color={colors.brand} />
              <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>{photo ? 'Change photo' : 'Choose a photo'}</Text>
            </Pressable>
          )}
        </Section>

        {template !== 'map' && (
          <Section title="Route colour">
            <View style={[styles.hRow, { flexWrap: 'wrap' }]}>
              {ROUTE_COLORS.map((c) => {
                const on = (routeColor ?? tpl.route) === c;
                return (
                  <Pressable key={c} onPress={() => { tap(); setRouteColor(c); }} accessibilityRole="button" accessibilityLabel={`Route colour ${c}`}
                    style={[styles.swatch, { borderColor: on ? colors.text : colors.separator }]}>
                    <View style={[styles.swatchIn, { backgroundColor: c }]} />
                  </Pressable>
                );
              })}
            </View>
          </Section>
        )}

        <Section title={`Show (${chosen.length} of 4)`}>
          <View style={[styles.hRow, { flexWrap: 'wrap' }]}>
            {available.map((k) => {
              const on = chosen.includes(k);
              return (
                <Pressable key={k} onPress={() => toggle(k)} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={[styles.chip, { backgroundColor: on ? colors.brand : colors.surface }]}>
                  {on && <Icon name="checkmark" size={13} color="#FFFFFF" />}
                  <Text variant="footnote" color={on ? '#FFFFFF' : colors.text} style={on ? { fontFamily: fonts.semibold } : undefined}>{STAT_LABEL[k]}</Text>
                </Pressable>
              );
            })}
            <Pressable onPress={() => { tap(); setRibbon((r) => !r); }} accessibilityRole="button" accessibilityState={{ selected: ribbon }}
              style={[styles.chip, { backgroundColor: ribbon && speeds ? colors.brand : colors.surface, opacity: speeds ? 1 : 0.4 }]} disabled={!speeds}>
              <Icon name="pulse" size={13} color={ribbon && speeds ? '#FFFFFF' : colors.textSecondary} />
              <Text variant="footnote" color={ribbon && speeds ? '#FFFFFF' : colors.text}>Speed graph</Text>
            </Pressable>
            {template !== 'map' && (
              <Pressable onPress={() => { tap(); setBike((b) => !b); }} accessibilityRole="button" accessibilityState={{ selected: bike }}
                style={[styles.chip, { backgroundColor: bike ? colors.brand : colors.surface }]}>
                <Icon name="bicycle" size={13} color={bike ? '#FFFFFF' : colors.textSecondary} />
                <Text variant="footnote" color={bike ? '#FFFFFF' : colors.text}>Bike at the finish</Text>
              </Pressable>
            )}
          </View>
        </Section>

        <Section title="Title">
          <TextInput value={spec.title} onChangeText={setTitle} maxLength={40} placeholder="Add a title" placeholderTextColor={colors.textTertiary}
            style={[styles.input, { backgroundColor: colors.surface, color: colors.text }]} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow} keyboardShouldPersistTaps="handled">
            {titles.map((t) => {
              const on = t === spec.title;
              return (
                <Pressable key={t} onPress={() => { tap(); setTitle(t); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                  style={[styles.chip, { backgroundColor: on ? colors.text : colors.surface }]}>
                  <Text variant="footnote" color={on ? colors.background : colors.text} style={on ? { fontFamily: fonts.semibold } : undefined}>{t}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </Section>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: colors.background, borderTopColor: colors.separator }]}>
        <ShareBar make={makeImage} fileName="splitride-ride" disabled={loading} />
      </View>

      {/* Full-size copy, off screen: this is what gets saved (drawn 2160 × 3840, saved 1440 × 2560). */}
      <View style={styles.offscreen} pointerEvents="none">
        <View ref={exportRef} collapsable={false} style={{ width: exportW, height: (exportW * 16) / 9, backgroundColor: template === 'sticker' ? 'transparent' : '#000' }}>
          {!loading && <StoryCanvas spec={spec} width={exportW} />}
        </View>
      </View>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: space.lg, fontFamily: fonts.semibold, letterSpacing: 0.3 }}>{title.toUpperCase()}</Text>
      {children}
    </View>
  );
}

/** Grey checks behind the see-through sticker, like photo editors show. */
function Checker({ w, h }: { w: number; h: number }) {
  const n = 14, s = w / n;
  return (
    <View style={{ position: 'absolute', top: 0, width: w, height: h, borderRadius: 18, overflow: 'hidden', flexDirection: 'row', flexWrap: 'wrap', backgroundColor: '#E4E4E0' }}>
      {Array.from({ length: n * Math.ceil(h / s) }, (_, i) => (
        <View key={i} style={{ width: s, height: s, backgroundColor: (Math.floor(i / n) + i) % 2 ? '#CFCFCA' : '#E4E4E0' }} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  round: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  copy: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 30, paddingHorizontal: 10, borderRadius: 15 },
  previewWrap: { alignItems: 'center', gap: space.sm, paddingTop: space.sm },
  preview: { borderRadius: 18, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  hRow: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg },
  tplItem: { alignItems: 'center', gap: 6, width: 64 },
  tplSwatch: { width: 56, height: 76, borderRadius: 14, borderWidth: 2.5, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  tplHalf: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '45%', opacity: 0.85 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  swatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatchIn: { width: 26, height: 26, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.15)' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 34, paddingHorizontal: 12, borderRadius: 17 },
  input: { marginHorizontal: space.lg, height: 48, borderRadius: radius.md, paddingHorizontal: space.md, fontFamily: fonts.medium, fontSize: 16 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.lg, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  offscreen: { position: 'absolute', left: -10000, top: 0, opacity: 1 },
});
