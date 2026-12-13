import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, PixelRatio, Platform, Pressable, ScrollView, StyleSheet, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { captureRef } from 'react-native-view-shot';
import { exploreStats } from '@/domain/explore';
import { formatKm } from '@/domain/format';
import { useLines } from '@/store/extras';
import { fonts, radius, space, useTheme } from '@/theme';
import { Icon, PosterCanvas, ROUTE_COLORS, ShareBar, STORY_TEMPLATES, Text, type PosterSpec, type StoryTemplate } from '@/ui';

const LOOKS: StoryTemplate[] = ['night', 'forest', 'sunset', 'paper'];
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/** "My city, ridden": every road you have been on, as one poster to share. */
export default function Poster() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenW, height: screenH } = useWindowDimensions();
  const lines = useLines((s) => s.lines);
  const loading = useLines((s) => s.loading);
  const [template, setTemplate] = useState<StoryTemplate>('night');
  const [color, setColor] = useState<string | null>(null);
  const [city, setCity] = useState<string | null>(null);
  const [found, setFound] = useState('');
  const exportRef = useRef<React.ComponentRef<typeof View>>(null);

  useEffect(() => { useLines.getState().load().catch(() => undefined); }, []);
  const stats = useMemo(() => exploreStats(lines, Number.MAX_SAFE_INTEGER), [lines]);
  const center = useMemo(() => {
    const pts = lines.flatMap((l) => l.pts);
    return pts.length ? { lat: median(pts.map((p) => p[0])), lng: median(pts.map((p) => p[1])) } : null;
  }, [lines]);

  // Name the city from the middle of all your rides (on the phone; you can change it).
  useEffect(() => {
    if (!center || Platform.OS === 'web') return;
    let alive = true;
    Location.reverseGeocodeAsync({ latitude: center.lat, longitude: center.lng })
      .then((r) => { const a = r[0]; if (alive && a) setFound(a.city ?? a.subregion ?? a.district ?? ''); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [center]);

  const tpl = STORY_TEMPLATES.find((t) => t.id === template)!;
  const first = lines.reduce((m, l) => Math.min(m, l.at), Infinity);
  const spec: PosterSpec = {
    template,
    color: color ?? tpl.route,
    city: city ?? found,
    since: Number.isFinite(first) ? new Date(first).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : '',
    lines,
    km: formatKm(stats.km),
    rides: stats.rides,
    areas: stats.areas,
  };

  const previewW = Math.min(screenW - space.lg * 2, (screenH * 0.66 * 9) / 16);
  const exportW = 2160 / PixelRatio.get();
  const tap = () => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined); };
  const makeImage = () => captureRef(exportRef as never, { format: 'png', quality: 1, result: 'tmpfile', width: 1440, height: 2560 });

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
        <Pressable onPress={() => router.back()} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close" style={[styles.round, { backgroundColor: colors.fill }]}>
          <Icon name="close" size={18} color={colors.textSecondary} />
        </Pressable>
        <Text variant="headline">City poster</Text>
        <View style={styles.round} />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 100, gap: space.lg }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <View style={styles.previewWrap}>
          <Animated.View key={template} entering={FadeIn.duration(220)} style={[styles.preview, { borderColor: colors.separator }]}>
            {lines.length ? <PosterCanvas spec={spec} width={previewW} /> : (
              <View style={{ width: previewW, height: (previewW * 16) / 9, alignItems: 'center', justifyContent: 'center', gap: space.sm, backgroundColor: colors.fill }}>
                {loading ? <ActivityIndicator color={colors.brand} /> : <Text variant="footnote" tone="secondary" align="center">Ride with GPS on and your roads show up here.</Text>}
              </View>
            )}
          </Animated.View>
        </View>

        <Section title="Look">
          <View style={styles.hRow}>
            {LOOKS.map((id) => {
              const t = STORY_TEMPLATES.find((x) => x.id === id)!;
              const on = id === template;
              return (
                <Pressable key={id} onPress={() => { tap(); setTemplate(id); setColor(null); }} accessibilityRole="button" accessibilityState={{ selected: on }} style={styles.tplItem}>
                  <View style={[styles.tplSwatch, { borderColor: on ? colors.brand : 'transparent' }]}>
                    <View style={[StyleSheet.absoluteFill, { backgroundColor: t.swatch[0], borderRadius: 12 }]} />
                    <View style={[styles.tplHalf, { backgroundColor: t.swatch[1] }]} />
                  </View>
                  <Text variant="caption" tone={on ? 'brand' : 'secondary'} style={on ? { fontFamily: fonts.semibold } : undefined}>{t.label}</Text>
                </Pressable>
              );
            })}
          </View>
        </Section>

        <Section title="Road colour">
          <View style={[styles.hRow, { flexWrap: 'wrap' }]}>
            {ROUTE_COLORS.map((c) => {
              const on = spec.color === c;
              return (
                <Pressable key={c} onPress={() => { tap(); setColor(c); }} accessibilityRole="button" accessibilityLabel={`Road colour ${c}`}
                  style={[styles.swatch, { borderColor: on ? colors.text : colors.separator }]}>
                  <View style={[styles.swatchIn, { backgroundColor: c }]} />
                </Pressable>
              );
            })}
          </View>
        </Section>

        <Section title="City">
          <TextInput value={spec.city} onChangeText={setCity} maxLength={24} placeholder="Your city, e.g. Noida" placeholderTextColor={colors.textTertiary}
            style={[styles.input, { backgroundColor: colors.surface, color: colors.text }]} />
          <Text variant="caption" tone="tertiary" style={{ paddingHorizontal: space.lg }}>Only rides you were on. A road ridden twice counts once.</Text>
        </Section>
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + space.md, backgroundColor: colors.background, borderTopColor: colors.separator }]}>
        <ShareBar make={makeImage} fileName="splitride-city" disabled={!lines.length} />
      </View>

      {/* Full-size copy, off screen: drawn 2160 × 3840, saved 1440 × 2560. */}
      <View style={styles.offscreen} pointerEvents="none">
        <View ref={exportRef} collapsable={false} style={{ width: exportW, height: (exportW * 16) / 9, backgroundColor: '#000' }}>
          {lines.length > 0 && <PosterCanvas spec={spec} width={exportW} />}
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

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  round: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  previewWrap: { alignItems: 'center', paddingTop: space.sm },
  preview: { borderRadius: 18, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
  hRow: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg },
  tplItem: { alignItems: 'center', gap: 6, width: 64 },
  tplSwatch: { width: 56, height: 76, borderRadius: 14, borderWidth: 2.5, overflow: 'hidden' },
  tplHalf: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '45%', opacity: 0.85 },
  swatch: { width: 36, height: 36, borderRadius: 18, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  swatchIn: { width: 26, height: 26, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(0,0,0,0.15)' },
  input: { marginHorizontal: space.lg, height: 48, borderRadius: radius.md, paddingHorizontal: space.md, fontFamily: fonts.medium, fontSize: 16 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: space.lg, paddingTop: space.sm, borderTopWidth: StyleSheet.hairlineWidth },
  offscreen: { position: 'absolute', left: -10000, top: 0 },
});
