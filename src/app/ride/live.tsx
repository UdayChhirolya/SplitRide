import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, ScrollView, Share, StyleSheet, Switch, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { litresForDistance, rangeKm, replayLedger } from '@/domain/fuel';
import { averageKmh, formatDuration, formatKmPrecise, formatLitres, formatRupees } from '@/domain/format';
import { useBikeView, useNow } from '@/hooks/useBikeView';
import { buildSampleStream } from '@/preview/sampleData';
import { haversineM, type GpsPoint } from '@/domain/geo';
import { ghostRace } from '@/domain/ghost';
import { notify } from '@/lib/confirm';
import { ledgerOf, useBike, type CompletedRide } from '@/store/bike';
import { useLiveLinks, useLiveShare, type Dest } from '@/store/share';
import { elevation, radius, space, useTheme } from '@/theme';
import { Avatar, Button, HoldButton, Icon, RideTimeline, RouteMap, Segmented, StatusChip, Text } from '@/ui';

const EMPTY: GpsPoint[] = [];
const MAP_EVERY_MS = 3_000;
const MAP_MAX_POINTS = 800;

/** Every n-th fix plus the last one: the map looks the same, the phone draws far less. */
function thin(route: GpsPoint[]): GpsPoint[] {
  if (route.length <= MAP_MAX_POINTS) return route;
  const k = Math.ceil(route.length / MAP_MAX_POINTS);
  const out = route.filter((_, i) => i % k === 0);
  if (out[out.length - 1] !== route[route.length - 1]) out.push(route[route.length - 1]);
  return out;
}

/**
 * The live map redraws at most every 3 s, from at most 800 points. Redrawing a
 * long ride's whole route on every GPS fix froze slower phones mid-ride.
 */
function useMapRoute(route: GpsPoint[]): GpsPoint[] {
  const [shown, setShown] = useState(() => thin(route));
  const lastAt = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, lastAt.current + MAP_EVERY_MS - Date.now());
    const id = setTimeout(() => { lastAt.current = Date.now(); setShown(thin(route)); }, wait);
    return () => clearTimeout(id);
  }, [route]);
  return shown;
}

export default function LiveRide() {
  const { colors, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { me, mate, settings, nameOf, mode, meId, hasPartner, bike, bikes } = useBikeView();
  // The full ride, every GPS fix: this is the one screen that shows it live.
  const anyActive = useBike((s) => s.active);
  const active = anyActive && anyActive.startedBy === meId ? anyActive : null;
  const [savedId, setSavedId] = useState<string | null>(null);
  const now = useNow(1000);

  // DESIGN PREVIEW ONLY: replays a recorded raw GPS stream at 1 Hz through the
  // real filter. In the app, src/tracking/tracker.ts feeds phone GPS instead.
  const stream = useRef(mode === 'preview' ? buildSampleStream() : []);
  useEffect(() => {
    if (!active || mode !== 'preview') return;
    let i = 0;
    const id = setInterval(() => {
      if (i >= stream.current.length) return;
      useBike.getState().addPoint({ ...stream.current[i++], t: Date.now() });
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restart only when a new ride begins
  }, [active?.id]);

  const mapRoute = useMapRoute(active?.route ?? EMPTY);

  if (savedId) return <RideSaved id={savedId} />;
  if (!active) {
    return (
      <View style={[styles.empty, { backgroundColor: colors.background }]}>
        <Icon name="navigate-circle-outline" size={44} color={colors.textTertiary} />
        <Text variant="title2">No ride in progress</Text>
        <Button label="Back to Home" variant="secondary" size="md" onPress={() => router.replace('/')} />
      </View>
    );
  }

  const km = active.distanceM / 1000;
  const elapsed = now - active.startedAt;
  const avg = elapsed > 60_000 ? km / (elapsed / 3_600_000) : null;
  const together = active.riderIds.length > 1;
  const acc = active.lastAccuracy;
  const weak = active.badStreak >= 3;
  // Speed right now, from the phone's last fix while it is fresh.
  const lastFix = active.route[active.route.length - 1];
  const nowKmh = lastFix && lastFix.speed != null && lastFix.speed >= 0 && now - lastFix.t < 10_000 ? Math.round(lastFix.speed * 3.6) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <RouteMap route={mapRoute} live style={{ flex: 1 }} padding={56} />

      <View style={[styles.topBar, { top: insets.top + space.sm }]}>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityRole="button" accessibilityLabel="Back to Home. The ride keeps recording." style={[styles.round, { backgroundColor: colors.surface }, elevation(colors, dark, 2)]}>
          <Icon name="chevron-down" size={22} />
        </Pressable>
        <View style={[styles.pill, { backgroundColor: colors.surface }, elevation(colors, dark, 2)]}>
          <Icon name={weak ? 'cellular-outline' : 'cellular'} size={15} color={weak ? colors.warning : colors.brand} />
          <Text variant="caption" numeric style={{ fontFamily: 'Inter_600SemiBold' }}>
            {weak ? 'Weak GPS' : acc == null ? 'Finding GPS' : `GPS ±${Math.round(acc)} m`}
          </Text>
        </View>
      </View>

      <View style={[styles.sheet, { backgroundColor: colors.surface, paddingBottom: insets.bottom + space.lg }, elevation(colors, dark, 2)]}>
        <View style={[styles.grabber, { backgroundColor: colors.fillStrong }]} />
        <View style={styles.between}>
          <StatusChip state="live" label={together ? `${me.name} & ${mate.name} riding` : `${nameOf(active.riderIds[0]) === 'You' ? 'You are' : nameOf(active.riderIds[0]) + ' is'} riding`} />
          {mode === "preview" ? <Text variant="caption" tone="tertiary">Preview replay</Text>
            : active.id.startsWith('offline-') ? (
              <View style={styles.bikeTag}><Icon name="cloud-offline-outline" size={13} color={colors.warning} /><Text variant="caption" color={colors.warning}>Saves when online</Text></View>
            ) : bikes.length > 1 ? (
              <View style={styles.bikeTag}><Icon name="bicycle" size={13} color={colors.textSecondary} /><Text variant="caption" tone="secondary" numberOfLines={1}>{bike.name}</Text></View>
            ) : null}
        </View>

        <View style={styles.heroRow} accessible accessibilityLabel={`${km.toFixed(2)} kilometres`}>
          <Text variant="hero" numeric style={{ fontSize: 76, lineHeight: 80 }}>{formatKmPrecise(km)}</Text>
          <Text variant="title2" tone="secondary" style={{ marginBottom: 12 }}>km</Text>
        </View>

        <View style={styles.metrics}>
          <Metric label="Time" value={formatDuration(elapsed, true)} />
          <Metric label="Speed" value={nowKmh != null ? `${nowKmh}` : avg ? `${Math.round(avg)}` : '—'} unit={nowKmh != null || avg ? (nowKmh != null ? 'km/h' : 'km/h avg') : undefined} />
          <Metric label="Fuel used" value={formatLitres(litresForDistance(km, settings.kmPerLitre))} unit="L" />
        </View>

        {hasPartner && <View style={[styles.together, { backgroundColor: colors.fill }]}>
          <View style={styles.avatars}>
            <Avatar initial={me.initial} color={colors.rider.me} size={28} />
            {together && <View style={{ marginLeft: -8 }}><Avatar initial={mate.initial} color={colors.rider.mate} size={28} /></View>}
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="callout">Riding together</Text>
            <Text variant="caption" tone="secondary">{together ? `Split 50/50 with ${mate.name}` : `Turn on if ${mate.name} is with you`}</Text>
          </View>
          <Switch value={together} onValueChange={(v) => useBike.getState().setTogether(v)} trackColor={{ true: colors.rider.together, false: colors.fillStrong }} thumbColor="#FFFFFF" accessibilityLabel="Riding together" />
        </View>}

        {mode === 'live' ? <AutoShareCard avgKmh={avg} /> : null}
        {mode === 'live' || mode === 'preview' ? <LiveShareCard km={km} avgKmh={avg} /> : null}

        <HoldButton label="Hold to End Ride" holdingLabel="Keep holding…" onComplete={() => { const r = useBike.getState().endRide(); if (r) setSavedId(r.id); }} />
        <View style={styles.footnote}>
          <Icon name="lock-closed" size={12} color={colors.textTertiary} />
          <Text variant="caption" tone="tertiary" numeric>Keeps tracking with the screen locked</Text>
        </View>
      </View>
    </View>
  );
}

/**
 * Share this ride as a live link (opens in any browser, iPhone too). Shows who
 * is watching and, in meet-up mode, how far apart you are.
 */
function LiveShareCard({ km: _km, avgKmh }: { km: number; avgKmh: number | null }) {
  const { colors } = useTheme();
  const share = useLiveShare();
  const hasLinks = useLiveLinks((x) => x.links.length > 0);
  const places = useBike((s) => s.places);
  const last = useBike((s) => s.active?.route[s.active.route.length - 1] ?? null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const clock = useNow(15_000);

  useEffect(() => {
    if (!share.on) return;
    share.poll().catch(() => undefined);
    const id = setInterval(() => useLiveShare.getState().poll().catch(() => undefined), 15_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- poll while this link is on
  }, [share.on, share.token]);

  const begin = async (dest: Dest | null) => {
    setBusy(true);
    try {
      await useLiveShare.getState().start(dest);
      setPicking(false);
    } catch (e) {
      notify('Could not share', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  };

  if (!share.on) {
    if (!picking) {
      return (
        <View style={{ gap: space.xs }}>
        <Pressable onPress={() => setPicking(true)} accessibilityRole="button" style={({ pressed }) => [styles.shareRow, { backgroundColor: colors.fill, opacity: pressed ? 0.7 : 1 }]}>
          <View style={[styles.shareIcon, { backgroundColor: colors.brandSoft }]}><Icon name="radio-outline" size={18} color={colors.brand} /></View>
          <View style={{ flex: 1 }}>
            <Text variant="callout">Share live location</Text>
            <Text variant="caption" tone="secondary">A link for anyone, works on iPhone too. Stops when the ride ends.</Text>
          </View>
          <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
        </Pressable>
        {!hasLinks && (
          <Pressable onPress={() => router.push('/live-links')} hitSlop={6} accessibilityRole="button" style={{ alignSelf: 'flex-start', paddingHorizontal: space.xs }}>
            <Text variant="footnote" tone="brand" style={{ fontFamily: 'Inter_600SemiBold' }}>Share every ride automatically</Text>
          </Pressable>
        )}
        </View>
      );
    }
    return (
      <View style={[styles.sharePick, { backgroundColor: colors.fill }]}>
        <Text variant="callout">Where are you going?</Text>
        <Text variant="caption" tone="secondary">They see the time left to get there. Skip it if you’re meeting them: they can share where they are.</Text>
        <View style={styles.destRow}>
          {places.slice(0, 6).map((p) => (
            <Pressable key={p.id} disabled={busy} onPress={() => begin({ name: p.name, lat: p.lat, lng: p.lng })} accessibilityRole="button"
              style={({ pressed }) => [styles.destChip, { backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 }]}>
              <Icon name="location" size={13} color={colors.brand} />
              <Text variant="footnote" numberOfLines={1}>{p.name}</Text>
            </Pressable>
          ))}
          <Pressable disabled={busy} onPress={() => begin(null)} accessibilityRole="button"
            style={({ pressed }) => [styles.destChip, { backgroundColor: colors.brand, opacity: pressed ? 0.7 : 1 }]}>
            {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Icon name="people" size={13} color="#FFFFFF" />}
            <Text variant="footnote" color="#FFFFFF" style={{ fontFamily: 'Inter_600SemiBold' }}>{places.length ? 'Just share' : 'Share link'}</Text>
          </Pressable>
        </View>
        <Pressable onPress={() => setPicking(false)} hitSlop={8} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
          <Text variant="footnote" tone="secondary">Cancel</Text>
        </Pressable>
      </View>
    );
  }

  // Meet-up: distance to the person watching, or time left to the destination.
  const speed = Math.max(18, avgKmh ?? 25);
  const gap = share.viewer && last ? haversineM(share.viewer, last) : null;
  const toDest = share.dest && last ? haversineM(share.dest, last) : null;
  const eta = (m: number) => Math.max(1, Math.round(((m * 1.3) / 1000 / speed) * 60));
  const fresh = share.viewer && clock - share.viewer.at < 5 * 60_000;

  return (
    <View style={[styles.sharePick, { backgroundColor: colors.brandSoft }]}>
      <View style={styles.between}>
        <View style={styles.bikeTag}>
          <View style={[styles.liveDot, { backgroundColor: colors.brand }]} />
          <Text variant="callout" tone="brand" style={{ fontFamily: 'Inter_600SemiBold' }}>Sharing live{share.dest ? ` · to ${share.dest.name}` : ''}</Text>
        </View>
        <Pressable onPress={() => useLiveShare.getState().stop()} hitSlop={8} accessibilityRole="button" accessibilityLabel="Stop sharing">
          <Text variant="footnote" tone="secondary">Stop</Text>
        </Pressable>
      </View>
      {gap != null && fresh ? (
        <Text variant="footnote" numeric>
          <Text variant="footnote" style={{ fontFamily: 'Inter_600SemiBold' }}>{share.viewer?.name ?? 'They'}</Text> {gap < 150 ? 'is right here' : `is ${(gap / 1000).toFixed(1)} km away · about ${eta(gap)} min`}
        </Text>
      ) : toDest != null ? (
        <Text variant="footnote" numeric>{toDest < 250 ? `Almost at ${share.dest?.name}` : `${(toDest / 1000).toFixed(1)} km to ${share.dest?.name} · about ${eta(toDest)} min`}</Text>
      ) : (
        <Text variant="footnote" tone="secondary">Anyone with the link sees your ride on a map until it ends.</Text>
      )}
      <Pressable onPress={() => useLiveShare.getState().send()} hitSlop={6} accessibilityRole="button" style={{ alignSelf: 'flex-start' }}>
        <Text variant="footnote" tone="brand" style={{ fontFamily: 'Inter_600SemiBold' }}>Send the link again</Text>
      </Pressable>
    </View>
  );
}

/**
 * Auto live share during my ride: who can see it right now (their saved links),
 * how far the one watching is, and "Not this ride" to stop it just for today.
 */
function AutoShareCard({ avgKmh }: { avgKmh: number | null }) {
  const { colors } = useTheme();
  const links = useLiveLinks((s) => s.links);
  const watching = useLiveLinks((s) => s.watching);
  const mine = useBike((s) => !!s.active && s.active.startedBy === s.meId);
  const rideId = useBike((s) => s.active?.id);
  const last = useBike((s) => s.active?.route[s.active.route.length - 1] ?? null);
  const clock = useNow(15_000);
  const [busy, setBusy] = useState(false);
  const on = links.some((l) => !l.paused);

  useEffect(() => {
    if (!mine || !on) return;
    const poll = () => useLiveLinks.getState().pollRide().catch(() => undefined);
    poll();
    const id = setInterval(poll, 15_000);
    return () => clearInterval(id);
  }, [mine, on, rideId]);

  if (!mine || !watching.length) return null;
  const speed = Math.max(18, avgKmh ?? 25);
  const near = watching.find((w) => w.viewer && clock - w.viewer.at < 5 * 60_000);
  const gap = near?.viewer && last ? haversineM(near.viewer, last) : null;
  const stop = async () => {
    setBusy(true);
    await useLiveLinks.getState().stopThisRide().catch((e) => notify('Could not stop it', e instanceof Error ? e.message : 'Try again.'));
    setBusy(false);
  };
  return (
    <View style={[styles.sharePick, { backgroundColor: colors.brandSoft }]}>
      <View style={styles.between}>
        <View style={[styles.bikeTag, { flex: 1 }]}>
          <View style={[styles.liveDot, { backgroundColor: colors.brand }]} />
          <Text variant="callout" tone="brand" numberOfLines={1} style={{ fontFamily: 'Inter_600SemiBold', flexShrink: 1 }}>Auto-sharing with {watching.map((w) => w.name).join(', ')}</Text>
        </View>
        <Pressable onPress={stop} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel="Stop auto share for this ride">
          {busy ? <ActivityIndicator size="small" color={colors.textSecondary} /> : <Text variant="footnote" tone="secondary">Not this ride</Text>}
        </Pressable>
      </View>
      {gap != null ? (
        <Text variant="footnote" numeric>
          <Text variant="footnote" style={{ fontFamily: 'Inter_600SemiBold' }}>{near?.viewer?.name ?? near?.name}</Text> {gap < 150 ? 'is right here' : `is ${(gap / 1000).toFixed(1)} km away · about ${Math.max(1, Math.round(((gap * 1.3) / 1000 / speed) * 60))} min`}
        </Text>
      ) : (
        <Text variant="footnote" tone="secondary">They see this ride on their saved link. It stops when the ride ends.</Text>
      )}
    </View>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.metric, { backgroundColor: colors.fill }]}>
      <Text variant="caption" tone="secondary">{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Text variant="title3" numeric>{value}</Text>
        {unit ? <Text variant="caption" tone="secondary">{unit}</Text> : null}
      </View>
    </View>
  );
}

/** After a ride: the summary plus the one question only the rider can answer. */
function RideSaved({ id }: { id: string }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { rides, purchases, me, mate, settings, hasPartner, places } = useBikeView();
  const reached = useLiveShare((s) => (s.reached?.rideId === id ? s.reached : null));
  const ride = rides.find((r) => r.id === id) as CompletedRide | undefined;
  if (!ride) {
    router.replace('/');
    return null;
  }
  const inv = replayLedger(ledgerOf(purchases, rides));
  const cost = inv.consumptions.find((c) => c.rideId === id)?.cost ?? 0;
  const who = ride.riderIds.length > 1 ? 'together' : 'me';
  const ghost = ghostRace(ride, rides, me.id);
  const end = ride.route?.[ride.route.length - 1];
  const reachedAt = ride.to ?? (end ? places.find((p) => haversineM(p, end) <= Math.max(150, p.radiusM + 50))?.name : undefined);
  const sayReached = () => {
    const text = `Reached ${reachedAt} ✓`;
    Linking.openURL(`whatsapp://send?text=${encodeURIComponent(text)}`).catch(() => Share.share({ message: text }).catch(() => undefined));
  };
  const avg = averageKmh(ride.distanceKm, ride.endedAt - ride.startedAt);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ flexGrow: 1 }} showsVerticalScrollIndicator={false}>
      <RouteMap route={ride.route ?? []} style={{ height: 240 }} padding={40} />
      <View style={{ flex: 1, padding: space.lg, gap: space.lg, paddingBottom: insets.bottom + space.lg }}>
        <View style={{ gap: 2 }}>
          <Text variant="subhead" tone="brand">Ride saved</Text>
          <View style={styles.heroRow}>
            <Text variant="display" numeric>{formatKmPrecise(ride.distanceKm)}</Text>
            <Text variant="title3" tone="secondary" style={{ marginBottom: 7 }}>km</Text>
          </View>
        </View>
        <RideTimeline startedAt={ride.startedAt} endedAt={ride.endedAt} />
        {ghost && (
          <Pressable onPress={() => router.replace({ pathname: '/ride/[id]', params: { id } })} accessibilityRole="button"
            style={[styles.shareRow, { backgroundColor: ghost.record ? colors.brandSoft : colors.fill }]}>
            <Icon name={ghost.record ? 'trophy' : 'timer-outline'} size={20} color={ghost.record ? colors.brand : colors.textSecondary} />
            <View style={{ flex: 1 }}>
              <Text variant="callout">{ghost.record ? 'You beat your ghost' : 'Ghost race'}</Text>
              <Text variant="caption" tone="secondary" numeric>
                {ghost.record ? `${formatDuration(-ghost.diffMs)} faster than your best ${ride.from} → ${ride.to}` : `${formatDuration(ghost.diffMs)} behind your best · #${ghost.rank} of ${ghost.n + 1}`}
              </Text>
            </View>
            <Icon name="chevron-forward" size={16} color={colors.textTertiary} />
          </Pressable>
        )}
        {reached?.place && (
          <View style={[styles.shareRow, { backgroundColor: colors.brandSoft }]}>
            <Icon name="checkmark-circle" size={20} color={colors.brand} />
            <Text variant="footnote" style={{ flex: 1 }}>The live link now shows <Text variant="footnote" style={{ fontFamily: 'Inter_600SemiBold' }}>Reached {reached.place}</Text>. Location sharing stopped.</Text>
          </View>
        )}
        <View style={styles.metrics}>
          <Metric label="Avg speed" value={avg ? `${Math.round(avg)}` : '—'} unit={avg ? 'km/h' : undefined} />
          <Metric label="Fuel" value={formatLitres(ride.distanceKm / ride.kmPerLitre)} unit="L" />
          <Metric label="Cost" value={formatRupees(cost, true)} />
        </View>
        <View style={{ gap: space.xs }}>
          <Text variant="headline">Who rode?</Text>
          {hasPartner && (
            <Segmented<'me' | 'together'>
              options={[{ value: 'me', label: 'Just me' }, { value: 'together', label: `Me & ${mate.name}` }]}
              value={who}
              onChange={(v) => useBike.getState().updateRide(id, { riderIds: v === 'together' ? [me.id, mate.id] : [me.id] })}
            />
          )}
          <Text variant="footnote" tone="secondary" numeric>
            {who === 'together' ? `Distance and fuel are split 50/50 with ${mate.name}.` : `Charged to you at the tank's average price. ${Math.round(rangeKm(inv.litres, settings.kmPerLitre))} km of range left.`}
          </Text>
        </View>
        <View style={{ flex: 1 }} />
        <Button label="Done" onPress={() => router.replace('/')} />
        <Button label="Make a ride story" icon="images-outline" variant="secondary" size="md" onPress={() => router.push({ pathname: '/ride/story', params: { id } })} />
        {reachedAt && !reached?.place && <Button label={`Send “Reached ${reachedAt}”`} icon="logo-whatsapp" variant="secondary" size="md" onPress={sayReached} />}
        <Button label="See map, speed and full details" variant="secondary" size="md" onPress={() => router.replace({ pathname: '/ride/[id]', params: { id } })} />
        <Button label="Not on the bike — delete ride" variant="plain" size="md" onPress={() => { useBike.getState().deleteRide(id); router.replace('/'); }} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  bikeTag: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 150 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  topBar: { position: 'absolute', left: space.md, right: space.md, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 36, paddingHorizontal: space.md, borderRadius: radius.pill },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: space.lg, paddingTop: space.sm, marginTop: -radius.xl, gap: space.md },
  grabber: { width: 36, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: space.xs },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  metrics: { flexDirection: 'row', gap: space.xs },
  metric: { flex: 1, borderRadius: radius.md, padding: space.sm, gap: 2 },
  together: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md },
  avatars: { flexDirection: 'row' },
  shareRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md },
  shareIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  sharePick: { gap: space.xs, padding: space.sm, borderRadius: radius.md },
  destRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  destChip: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 32, paddingHorizontal: 10, borderRadius: 16, maxWidth: 160 },
  liveDot: { width: 8, height: 8, borderRadius: 4 },
  footnote: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
});
