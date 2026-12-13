import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { averageKmh, formatClockRange, formatDuration, formatKmPrecise, formatLitres, formatRupees } from '@/domain/format';
import { ghostRace } from '@/domain/ghost';
import { smoothScore } from '@/domain/smooth';
import { rideStats } from '@/domain/rideStats';
import { topSpeedKmh } from '@/domain/speed';
import { useBikeView } from '@/hooks/useBikeView';
import { useRideRoute } from '@/hooks/useRideRoute';
import { confirm, notify } from '@/lib/confirm';
import { useBike } from '@/store/bike';
import { TRIP_KINDS } from '@/store/trips';
import { fonts, radius, space, useTheme } from '@/theme';
import { ActivityItem, Avatar, Badge, Button, Card, DetailRow, Disclosure, GhostCard, Icon, PURPOSES, RideTimeline, RouteMap, SmoothCard, Text } from '@/ui';

const SOURCE = { auto: 'Started on its own', manual: 'Started with the button', entered: 'Added by hand' } as const;

/** One ride: where it went, when it started and ended, how long, how fast, what it cost, and every change made to it. */
export default function RideDetail() {
  const { id, object } = useLocalSearchParams<{ id: string; object?: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { rides, me, mate, meId, riderColor, riderLabel, costByRide, activity, personName } = useBikeView();
  const ride = rides.find((r) => r.id === id);
  const { route, loading } = useRideRoute(ride);
  const [objecting, setObjecting] = useState(object === '1');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [moving, setMoving] = useState(false);
  const [notBike, setNotBike] = useState(false);
  const [guestOpen, setGuestOpen] = useState(false);
  const [guestName, setGuestName] = useState('');
  const bikes = useBike((s) => s.bikes);
  const groupId = useBike((s) => s.groupId);

  useEffect(() => { useBike.getState().loadActivity().catch(() => undefined); }, []);
  const history = useMemo(() => activity.filter((a) => a.target_id === id), [activity, id]);
  const stats = useMemo(() => rideStats(route), [route]);

  const top = useMemo(() => topSpeedKmh(route), [route]);
  const smooth = useMemo(() => smoothScore(route), [route]);
  const ghost = useMemo(() => (ride ? ghostRace(ride, rides, meId) : null), [ride, rides, meId]);
  // A ride right before or after this one, cut off by a weak signal: offer to join them.
  const neighbour = useMemo(() => {
    if (!ride || ride.startedBy !== meId || ride.source === 'entered') return null;
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
    return rides.find((r) => r.id !== ride.id && r.startedBy === meId && !r.flag && !ride.flag && same(r.riderIds, ride.riderIds)
      && ((r.startedAt >= ride.endedAt - 60_000 && r.startedAt - ride.endedAt <= 30 * 60_000)
        || (ride.startedAt >= r.endedAt - 60_000 && ride.startedAt - r.endedAt <= 30 * 60_000))) ?? null;
  }, [rides, ride, meId]);
  // The same trip on other days (same From and To), for "faster than usual".
  const usual = useMemo(() => {
    if (!ride?.from || !ride.to) return null;
    const key = (r: { from?: string; to?: string }) => `${r.from ?? ''}→${r.to ?? ''}`.toLowerCase().trim();
    const same = rides.filter((r) => r.id !== ride.id && key(r) === key(ride));
    if (same.length < 2) return null;
    const mid = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a[Math.floor(a.length / 2)]; };
    return { n: same.length, ms: mid(same.map((r) => r.endedAt - r.startedAt)), km: mid(same.map((r) => r.distanceKm)) };
  }, [rides, ride]);
  const gps = useMemo(() => {
    const acc = route.map((p) => p.accuracy).filter((a): a is number => typeof a === 'number' && a > 0);
    return { n: route.length, acc: acc.length ? Math.round(acc.reduce((a, b) => a + b, 0) / acc.length) : null };
  }, [route]);

  const close = () => (router.canGoBack() ? router.back() : router.replace('/rides'));

  if (!ride) {
    return (
      <View style={[styles.empty, { backgroundColor: colors.background }]}>
        <Icon name="map-outline" size={40} color={colors.textTertiary} />
        <Text variant="title3">Ride not found</Text>
        <Text variant="footnote" tone="secondary" align="center">It may have been deleted. Check the change history in Settings.</Text>
        <Pressable onPress={close} accessibilityRole="button"><Text variant="callout" tone="brand">Back</Text></Pressable>
      </View>
    );
  }

  const ms = ride.endedAt - ride.startedAt;
  const avg = averageKmh(ride.distanceKm, ms);
  const cost = costByRide.get(ride.id);
  const together = ride.riderIds.length > 1;
  const day = new Date(ride.startedAt).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const hasMap = route.length > 1;
  const hand = ride.source === 'entered';
  const addedBy = ride.startedBy ? personName(ride.startedBy) : null;
  const waitingOnMe = ride.pendingFor === meId && !ride.flag;
  const myFlag = ride.flag?.by === meId;

  const run = async (fn: () => Promise<void>, ok?: () => void) => {
    setBusy(true);
    try {
      await fn();
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      ok?.();
    } catch (e) {
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  };
  const approve = () => run(() => useBike.getState().approveRide(ride.id));
  // One tap: tells the partner it wasn't on the bike. They can fix or delete it; nothing is lost.
  const notTheBike = () => run(() => useBike.getState().flagRide(ride.id, 'Not the bike'));
  const sendObjection = () => {
    if (reason.trim().length < 3) { notify('Add a reason', `Say what is wrong with this ride. ${mate.name} will see it.`); return; }
    run(() => useBike.getState().flagRide(ride.id, reason.trim()), () => { setObjecting(false); setReason(''); });
  };
  const otherBikes = bikes.filter((b) => b.id !== groupId);
  const canMove = otherBikes.length > 0 && ride.startedBy === meId;
  const moveTo = (to: { id: string; name: string }) =>
    confirm(`Move this ride to ${to.name}?`, `It leaves this bike's rides and petrol split and counts on ${to.name} instead. Both bikes' history shows the move.`, 'Move', () =>
      run(() => useBike.getState().moveRide(ride.id, to.id), () => { setMoving(false); close(); }));
  // A plain-text summary for WhatsApp: no map or location, only what the ride cost.
  const share = () => {
    const who = together ? `${me.name} & ${mate.name}` : riderLabel(ride.riderIds);
    const where = ride.from && ride.to ? `${ride.from} → ${ride.to}` : ride.note ?? null;
    const lines = [
      `${who} · ${day}`,
      where,
      `${formatKmPrecise(ride.distanceKm)} km in ${Math.max(1, Math.round(ms / 60_000))} min${avg ? ` · ${Math.round(avg)} km/h avg` : ''}`,
      cost != null ? `Petrol: ${formatRupees(cost, true)}${together ? ' (split 50/50)' : ''}` : null,
      '',
      'Tracked with SplitRide',
    ].filter((l) => l !== null);
    Share.share({ message: lines.join('\n') }).catch(() => undefined);
  };
  const onRide = ride.riderIds.includes(meId);
  const saveGuest = () => {
    if (!guestName.trim()) { notify('Add a name', 'Who borrowed the bike?'); return; }
    run(() => useBike.getState().setGuest(ride.id, guestName.trim()), () => { setGuestOpen(false); setGuestName(''); });
  };
  const join = (other: typeof ride) => confirm(
    'Join these two rides?',
    `${formatClockRange(Math.min(ride.startedAt, other.startedAt), Math.max(ride.endedAt, other.endedAt))}. For a trip the phone split in two (weak signal, long stop). The distance adds up; the history keeps both.`,
    'Join', () => run(() => useBike.getState().mergeRides(ride.id, other.id)));
  const withdraw = () => confirm('Undo “not the bike”?', 'The ride stays as it is. The change history keeps both steps.', 'Undo', () => run(() => useBike.getState().clearFlag(ride.id)));

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
        <Pressable onPress={() => router.push({ pathname: '/ride/story', params: { id: ride.id } })} onLongPress={share} hitSlop={12} accessibilityRole="button" accessibilityLabel="Share this ride as a story" style={[styles.close, { backgroundColor: colors.fill }]}>
          <Icon name="share-outline" size={17} color={colors.textSecondary} />
        </Pressable>
        <Text variant="headline">Ride details</Text>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close" style={[styles.close, { backgroundColor: colors.fill }]}>
          <Icon name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxl }]} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {waitingOnMe && (
          <Card style={[{ gap: space.md }, { borderWidth: 1, borderColor: colors.warningSoft }]}>
            <View style={styles.row}>
              <View style={[styles.iconTile, { backgroundColor: colors.warningSoft }]}><Icon name="time" size={18} color={colors.warning} /></View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text variant="headline">Needs your OK</Text>
                <Text variant="footnote" tone="secondary">
                  {addedBy ?? mate.name} {hand ? 'added this ride' : 'changed this ride'} and it raises what you pay. Approve it, or say it wasn’t the bike.
                </Text>
              </View>
            </View>
            <View style={styles.actions}>
              <Button label="Approve" icon="checkmark" size="md" style={{ flex: 1 }} loading={busy} onPress={approve} />
              <Button label="Not the bike" size="md" variant="secondary" style={{ flex: 1 }} loading={busy} onPress={notTheBike} />
            </View>
          </Card>
        )}

        {ride.flag && (
          <Card style={{ gap: space.sm, backgroundColor: colors.dangerSoft }}>
            <View style={styles.row}>
              <Icon name="flag" size={18} color={colors.danger} />
              <Text variant="headline" color={colors.danger} style={{ flex: 1 }}>{myFlag ? 'You said this wasn’t the bike' : `${personName(ride.flag.by)} says this wasn’t the bike`}</Text>
            </View>
            {ride.flag.reason !== 'Not the bike' && <Text variant="callout">“{ride.flag.reason}”</Text>}
            <Text variant="footnote" tone="secondary">
              {myFlag
                ? 'Undo it if you tapped by mistake, or once the ride is fixed.'
                : `Fix it with Edit ride, delete it if it wasn’t the bike, or talk it over. Only ${personName(ride.flag.by)} can undo this.`}
            </Text>
            {myFlag && <Button label="Undo" size="sm" variant="secondary" style={{ alignSelf: 'flex-start' }} onPress={withdraw} />}
          </Card>
        )}

        {objecting && (
          <Card style={{ gap: space.sm }}>
            <Text variant="headline">What’s wrong with this ride?</Text>
            <TextInput
              value={reason}
              onChangeText={setReason}
              maxLength={200}
              autoFocus
              multiline
              placeholder={`e.g. I wasn't on the bike, it was ${(mate.name || 'their').split(' ')[0]}'s ride`}
              placeholderTextColor={colors.textTertiary}
              style={[styles.input, { backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text }]}
            />
            <Text variant="footnote" tone="secondary">{mate.name} sees this on the ride and in the change history. Nothing is deleted.</Text>
            <View style={styles.actions}>
              <Button label="Send objection" icon="flag" variant="destructive" size="md" style={{ flex: 1 }} loading={busy} onPress={sendObjection} />
              <Button label="Cancel" variant="secondary" size="md" style={{ flex: 0.6 }} onPress={() => { setObjecting(false); setReason(''); }} />
            </View>
          </Card>
        )}

        {hasMap ? (
          <RouteMap route={route} style={styles.map} padding={28} interactive />
        ) : (
          <View style={[styles.map, styles.noMap, { backgroundColor: hand ? colors.handSoft : colors.fill }]}>
            {loading ? <ActivityIndicator color={colors.textTertiary} /> : (
              <>
                <Icon name={hand ? 'create-outline' : 'map-outline'} size={26} color={hand ? colors.hand : colors.textTertiary} />
                <Text variant="footnote" tone="secondary" align="center">
                  {hand ? 'Added by hand, so there is no GPS route.' : 'No GPS route was saved for this ride.'}
                </Text>
              </>
            )}
          </View>
        )}

        {hasMap && (
          <View style={styles.ends}>
            <PlaceEnd label="Start" name={ride.from} point={route[0]} />
            <PlaceEnd label="End" name={ride.to} point={route[route.length - 1]} />
          </View>
        )}

        <View style={{ gap: 2 }}>
          <Text variant="subhead" tone="secondary">{day}</Text>
          <View style={styles.heroRow}>
            <Text variant="display" numeric>{formatKmPrecise(ride.distanceKm)}</Text>
            <Text variant="title3" tone="secondary" style={{ marginBottom: 7 }}>km</Text>
          </View>

        </View>

        <Card>
          <RideTimeline startedAt={ride.startedAt} endedAt={ride.endedAt} />
        </Card>

        <View style={styles.grid}>
          <Metric label="Avg speed" value={avg ? `${Math.round(avg)}` : '—'} unit={avg ? 'km/h' : undefined} />
          <Metric label="Top speed" value={top ? `${Math.round(top)}` : '—'} unit={top ? 'km/h' : undefined} />
          <Metric label="Fuel used" value={formatLitres(ride.distanceKm / ride.kmPerLitre)} unit="L" />
          <Metric label="Cost" value={cost != null ? formatRupees(cost, true) : '—'} />
        </View>

        {ghost && ride.from && ride.to && <GhostCard g={ghost} ms={ms} trip={`${ride.from} → ${ride.to}`} />}
        {smooth && <SmoothCard s={smooth} />}

        <Pressable onPress={() => router.push({ pathname: '/ride/story', params: { id: ride.id } })} accessibilityRole="button"
          style={({ pressed }) => [styles.story, { backgroundColor: colors.inverse, transform: [{ scale: pressed ? 0.985 : 1 }] }]}>
          <View style={[styles.storyIcon, { backgroundColor: 'rgba(255,255,255,0.12)' }]}><Icon name="images" size={18} color={colors.onInverse} /></View>
          <View style={{ flex: 1 }}>
            <Text variant="headline" color={colors.onInverse}>Make a ride story</Text>
            <Text variant="caption" color={colors.onInverse} style={{ opacity: 0.7 }}>Route art for Instagram and WhatsApp</Text>
          </View>
          <Icon name="chevron-forward" size={16} color={colors.onInverse} />
        </Pressable>

        {onRide && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary">What was this ride for?</Text>
            <View style={styles.purposeRow}>
              {PURPOSES.map((p) => {
                const on = ride.purpose === p.value;
                return (
                  <Pressable key={p.value} accessibilityRole="button" accessibilityState={{ selected: on }}
                    onPress={() => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined); useBike.getState().setPurpose(ride.id, on ? null : p.value).catch((e) => notify('Could not save', e instanceof Error ? e.message : 'Try again.')); }}
                    style={({ pressed }) => [styles.purpose, { backgroundColor: on ? colors.brand : colors.surface, opacity: pressed ? 0.8 : 1 }]}>
                    <Icon name={p.icon} size={15} color={on ? '#FFFFFF' : colors.textSecondary} />
                    <Text variant="footnote" color={on ? '#FFFFFF' : colors.text} style={on ? { fontFamily: fonts.semibold } : undefined}>{p.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <Disclosure title="More details" subtitle="Moving time, stops, cost per km, GPS" icon="list">
          {usual && (() => {
            const diff = Math.round((ms - usual.ms) / 60_000);
            return (
              <>
                <DetailRow label="Usual for this trip" hint={`${ride.from} → ${ride.to} · ${usual.n} rides`} value={`${formatDuration(usual.ms)} · ${formatKmPrecise(usual.km)} km`} />
                <DetailRow label="This ride" value={diff ? `${Math.abs(diff)} min ${diff < 0 ? 'faster' : 'slower'}` : 'About usual'} />
              </>
            );
          })()}
          {stats && <DetailRow label="Moving" value={formatDuration(stats.movingMs)} />}
          {stats && <DetailRow label="Stopped" value={`${formatDuration(stats.stoppedMs)}${stats.stops ? ` · ${stats.stops} stop${stats.stops > 1 ? 's' : ''}` : ''}`} />}
          {stats && stats.longestStopMs > 0 && <DetailRow label="Longest stop" value={formatDuration(stats.longestStopMs)} />}
          {stats && (() => {
            const moving = stats.zones.slow + stats.zones.steady + stats.zones.fast;
            if (moving <= 0) return null;
            const pct = (v: number) => Math.round((v / moving) * 100);
            return <DetailRow label="Traffic" hint="Share of moving time" value={`${pct(stats.zones.slow)}% slow · ${pct(stats.zones.steady)}% steady · ${pct(stats.zones.fast)}% fast`} />;
          })()}
          <DetailRow label="Petrol used" value={`${formatLitres(ride.distanceKm / ride.kmPerLitre)} L at ${ride.kmPerLitre} km/L`} />
          {cost != null && ride.distanceKm > 0.05 && (
            <DetailRow label="Cost per km" value={`₹${(cost / ride.distanceKm).toFixed(2)}`} hint={together ? `Each pays ${formatRupees(cost / 2, true)}` : undefined} />
          )}
          {gps.n > 0 && <DetailRow label="GPS points" value={`${gps.n}${gps.acc != null ? ` · ±${gps.acc} m` : ''}`} hint="More points and a smaller ± mean a truer route" />}
          <DetailRow label="How it started" value={SOURCE[ride.source]} />
          {addedBy && <DetailRow label="Recorded by" value={ride.startedBy === meId ? 'You' : addedBy} />}
          <DetailRow label="Time" value={formatDuration(ms)} hint={new Date(ride.startedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} />
        </Disclosure>


        <Card style={{ gap: space.sm }}>
          <View style={styles.row}>
            <Avatar initial={together ? '2' : ride.riderIds[0] === meId ? me.initial : mate.initial} color={riderColor(ride.riderIds)} size={36} />
            <View style={{ flex: 1 }}>
              <Text variant="callout">{together ? `${me.name} & ${mate.name}` : riderLabel(ride.riderIds)}</Text>
              <Text variant="footnote" tone="secondary">{together ? 'Split 50/50' : 'Solo ride'} · {SOURCE[ride.source]} · {ride.kmPerLitre} km/L</Text>
            </View>
          </View>
          {(hand || ride.pendingFor) && (
            <View style={styles.badges}>
              {hand && <Badge tone="hand" icon="create-outline" label={addedBy ? `Added by ${ride.startedBy === meId ? 'you' : addedBy}` : 'Added by hand'} />}
              {ride.pendingFor && ride.pendingFor !== meId && <Badge tone="warning" icon="time-outline" label={`Waiting for ${personName(ride.pendingFor)} to approve`} />}
            </View>
          )}
          {ride.note ? <Text variant="footnote" tone="secondary">Note: {ride.note}</Text> : null}
          {ride.guest && (
            <View style={[styles.guest, { backgroundColor: ride.guest.paidAt ? colors.brandSoft : colors.warningSoft }]}>
              <Icon name={ride.guest.paidAt ? 'checkmark-circle' : 'person-add'} size={18} color={ride.guest.paidAt ? colors.brand : colors.warning} />
              <View style={{ flex: 1 }}>
                <Text variant="callout">{ride.guest.name} rode the bike</Text>
                <Text variant="caption" tone="secondary" numeric>
                  {ride.guest.paidAt ? `Paid ${cost != null ? formatRupees(cost, true) : ''} · stays on ${riderLabel(ride.riderIds)}'s share` : `${cost != null ? formatRupees(cost, true) : 'Petrol'} to collect · counted on ${riderLabel(ride.riderIds)}'s share till then`}
                </Text>
              </View>
              {onRide && (
                <Pressable onPress={() => run(() => useBike.getState().setGuestPaid(ride.id, !ride.guest!.paidAt))} hitSlop={8} accessibilityRole="button">
                  <Text variant="footnote" tone="brand" style={{ fontFamily: fonts.semibold }}>{ride.guest.paidAt ? 'Undo' : 'Got it'}</Text>
                </Pressable>
              )}
            </View>
          )}
        </Card>

        <View style={styles.chips}>
          <ActionChip icon="create-outline" label="Edit ride" onPress={() => router.push({ pathname: '/ride/add', params: { id: ride.id } })} />
          {neighbour && (
            <ActionChip icon="git-merge-outline" label={`Join ${formatClockRange(neighbour.startedAt, neighbour.endedAt)}`} busy={busy} onPress={() => join(neighbour)} />
          )}
          {onRide && !ride.guest && !guestOpen && (
            <ActionChip icon="person-add-outline" label="A friend rode" onPress={() => setGuestOpen(true)} />
          )}
          {ride.guest && onRide && (
            <ActionChip icon="person-remove-outline" label="Not a friend's ride" onPress={() => run(() => useBike.getState().setGuest(ride.id, null))} />
          )}
          {ride.startedBy === meId && ride.source !== 'entered' && !notBike && (
            <ActionChip icon="train-outline" label="Not the bike" onPress={() => setNotBike(true)} />
          )}
          {canMove && !moving && (
            <ActionChip icon="swap-horizontal" label="Other bike" onPress={() => setMoving(true)} />
          )}
          {!ride.flag && !objecting && !waitingOnMe && ride.startedBy !== meId && (
            <ActionChip icon="close-circle-outline" label="Not the bike?" tone="danger" onPress={notTheBike} />
          )}
        </View>
        {guestOpen && (
          <Card style={{ gap: space.sm }}>
            <Text variant="headline">Who borrowed the bike?</Text>
            <TextInput value={guestName} onChangeText={setGuestName} autoFocus maxLength={30} placeholder="Friend's name" placeholderTextColor={colors.textTertiary}
              onSubmitEditing={saveGuest} returnKeyType="done"
              style={[styles.input, { minHeight: 48, backgroundColor: colors.surfaceMuted, borderColor: colors.border, color: colors.text }]} />
            <Text variant="footnote" tone="secondary">
              The petrol ({cost != null ? formatRupees(cost, true) : 'this ride'}) stays on {ride.riderIds.length > 1 ? 'your split' : 'your share'}, so {mate.name} pays nothing for it. Money shows it as yours to collect until you mark it paid.
            </Text>
            <View style={styles.actions}>
              <Button label="Save" size="md" style={{ flex: 1 }} loading={busy} onPress={saveGuest} />
              <Button label="Cancel" variant="secondary" size="md" style={{ flex: 0.6 }} onPress={() => setGuestOpen(false)} />
            </View>
          </Card>
        )}
        {notBike && (
          <Card style={{ gap: space.sm }}>
            <Text variant="headline">How did you go?</Text>
            <Text variant="footnote" tone="secondary">It leaves the bike’s rides and petrol split and moves to Other trips, on this phone only.</Text>
            <View style={styles.kinds}>
              {TRIP_KINDS.map((k) => (
                <Pressable key={k.kind} accessibilityRole="button" accessibilityLabel={k.label}
                  onPress={() => { useBike.getState().notTheBike(ride.id, k.kind); close(); }}
                  style={({ pressed }) => [styles.kind, { backgroundColor: colors.fill, transform: [{ scale: pressed ? 0.95 : 1 }] }]}>
                  <Icon name={k.icon} size={18} color={colors.text} />
                  <Text variant="caption">{k.label}</Text>
                </Pressable>
              ))}
            </View>
            <Button label="Cancel" size="sm" variant="plain" onPress={() => setNotBike(false)} />
          </Card>
        )}
        {moving && (
          <Card style={{ gap: space.sm }}>
            <Text variant="headline">Which bike was it?</Text>
            <Text variant="footnote" tone="secondary">For when you took another bike and the ride went on this one.</Text>
            {otherBikes.map((b) => (
              <Pressable key={b.id} onPress={() => moveTo(b)} disabled={busy} accessibilityRole="button"
                style={({ pressed }) => [styles.moveRow, { backgroundColor: colors.surfaceMuted, opacity: pressed ? 0.7 : 1 }]}>
                <Icon name="bicycle" size={20} color={colors.brand} />
                <View style={{ flex: 1 }}>
                  <Text variant="callout">{b.name}</Text>
                  {b.plate ? <Text variant="caption" tone="secondary">{b.plate}</Text> : null}
                </View>
                {busy ? <ActivityIndicator color={colors.brand} /> : <Icon name="chevron-forward" size={16} color={colors.textTertiary} />}
              </Pressable>
            ))}
            <Button label="Cancel" variant="plain" size="md" onPress={() => setMoving(false)} />
          </Card>
        )}

        {history.length > 0 && (
          <View style={{ gap: space.sm }}>
            <Text variant="headline">Changes to this ride</Text>
            <Card>
              {history.map((h, i) => <ActivityItem key={h.id} row={h} nameOf={personName} last={i === history.length - 1} />)}
            </Card>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/** "Start · Flat", or a button to give that spot a name so future rides are labelled. */
function PlaceEnd({ label, name, point }: { label: string; name?: string; point?: { lat: number; lng: number } }) {
  const { colors } = useTheme();
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  if (!point) return null;
  const save = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try {
      await useBike.getState().savePlace(text.trim(), point.lat, point.lng);
      setEditing(false);
    } catch (e) {
      notify('Could not save the place', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(false);
  };
  if (editing) {
    return (
      <View style={[styles.end, { backgroundColor: colors.surface, borderColor: colors.brand }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          autoFocus
          maxLength={30}
          placeholder={label === 'Start' ? 'e.g. Flat' : 'e.g. College'}
          placeholderTextColor={colors.textTertiary}
          onSubmitEditing={save}
          returnKeyType="done"
          style={[styles.endInput, { color: colors.text }]}
        />
        <Pressable onPress={save} disabled={busy} hitSlop={8} accessibilityRole="button" accessibilityLabel="Save place">
          {busy ? <ActivityIndicator size="small" color={colors.brand} /> : <Icon name="checkmark-circle" size={22} color={colors.brand} />}
        </Pressable>
      </View>
    );
  }
  return (
    <Pressable
      onPress={() => { setText(name ?? ''); setEditing(true); }}
      accessibilityRole="button"
      accessibilityHint="Name this spot. Rides that start or end here get this name."
      style={[styles.end, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      <View style={{ flex: 1 }}>
        <Text variant="caption" tone="secondary">{label}</Text>
        <Text variant="callout" tone={name ? 'primary' : 'brand'} numberOfLines={1}>{name ?? 'Name this place'}</Text>
      </View>
      <Icon name={name ? 'pencil' : 'add-circle'} size={16} color={name ? colors.textTertiary : colors.brand} />
    </Pressable>
  );
}

function Metric({ label, value, unit }: { label: string; value: string; unit?: string }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.metric, { backgroundColor: colors.surface }]}>
      <Text variant="caption" tone="secondary">{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 3 }}>
        <Text variant="title2" numeric>{value}</Text>
        {unit ? <Text variant="footnote" tone="secondary">{unit}</Text> : null}
      </View>
    </View>
  );
}

/** A small pill for the ride's less common actions, so they don't crowd the page. */
function ActionChip({ icon, label, onPress, busy, tone }: { icon: React.ComponentProps<typeof Icon>['name']; label: string; onPress: () => void; busy?: boolean; tone?: 'danger' }) {
  const { colors } = useTheme();
  const tint = tone === 'danger' ? colors.danger : colors.text;
  return (
    <Pressable onPress={onPress} disabled={busy} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [styles.chip, { backgroundColor: colors.surface, borderColor: colors.border, opacity: pressed || busy ? 0.6 : 1 }]}>
      {busy ? <ActivityIndicator size="small" color={tint} /> : <Icon name={icon} size={15} color={tint} />}
      <Text variant="footnote" color={tint} style={{ fontFamily: fonts.semibold }} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, paddingHorizontal: 12, borderRadius: 17, borderWidth: StyleSheet.hairlineWidth },
  story: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.lg },
  storyIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  purposeRow: { flexDirection: 'row', gap: 6 },
  purpose: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, height: 38, borderRadius: 12, paddingHorizontal: 4 },
  guest: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.md },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  kind: { width: '31.5%', alignItems: 'center', gap: 4, paddingVertical: 10, borderRadius: 12 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  bar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: space.lg, paddingBottom: space.sm },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  page: { paddingHorizontal: space.lg, gap: space.lg },
  map: { height: 260, borderRadius: radius.lg, overflow: 'hidden' },
  noMap: { alignItems: 'center', justifyContent: 'center', gap: space.xs, height: 140, paddingHorizontal: space.xl },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  metric: { flexBasis: '48%', flexGrow: 1, borderRadius: radius.md, padding: space.md, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', gap: space.sm },
  iconTile: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  moveRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.md },
  input: { minHeight: 76, borderRadius: radius.md, borderWidth: 1, padding: space.sm, fontFamily: fonts.regular, fontSize: 16, textAlignVertical: 'top', outlineStyle: 'none' } as never,
  ends: { flexDirection: 'row', gap: space.xs, marginTop: -space.sm },
  end: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 52, paddingHorizontal: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  endInput: { flex: 1, fontFamily: fonts.medium, fontSize: 15, padding: 0, outlineStyle: 'none' } as never,
});
