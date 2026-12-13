import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import * as Haptics from 'expo-haptics';
import { Alert, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dayName, formatClock, formatClockRange, formatDuration, formatKm, formatRupees } from '@/domain/format';
import { kmSince } from '@/domain/fuel';
import { weekStart, weekStats } from '@/domain/insights';
import { useAutoDetectBlocked } from '@/hooks/useAutoDetectBlocked';
import { useBatteryRestricted } from '@/hooks/useBatteryRestricted';
import { openBatterySettings } from '@/tracking/battery';
import { greeting, useBikeView, useNow } from '@/hooks/useBikeView';
import { PENDING_PARTNER, useBike } from '@/store/bike';
import { useToast } from '@/store/toast';
import { fonts, space, useTheme } from '@/theme';
import { ensureRidePermission, restartTracking } from '@/tracking/tracker';
import { Avatar, BikeMenu, Button, Card, Icon, LargeHeader, WeekCard, ParkingCard, ReviewRides, StatusChip, TankBar, Text, Stagger } from '@/ui';
import { useTabBarSpace } from '@/ui/TabPager';
import { api, type ReclaimRequest } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { readLocalValue, writeLocal } from '@/lib/local';
import { alertsAllowed, askForAlerts } from '@/notify/alerts';
import { openPetrolPumps } from '@/hooks/useParking';
import { Attention } from '@/ui/Attention';

export default function Home() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const tabSpace = useTabBarSpace();
  const v = useBikeView();
  const { bike, me, mate, meId, settings, rides, purchases, active, inv, range, low, tank, settlement, nameOf, costByRide, mode, hasPartner, inviteCode, permissionsAsked, toReview, service, trackingGap, parking, places, personName } = v;
  const [starting, setStarting] = useState(false);
  const [bikeMenu, setBikeMenu] = useState(false);
  const [joining, setJoining] = useState(false);
  const autoBlocked = useAutoDetectBlocked(mode === 'live' && permissionsAsked && settings.autoDetect);
  const battery = useBatteryRestricted(mode === 'live' && permissionsAsked);

  useEffect(() => {
    if (mode === 'live' && !permissionsAsked) router.push('/permissions');
  }, [mode, permissionsAsked]);
  // People who set up before notifications existed: offer them once.
  const [askAlerts, setAskAlerts] = useState(false);
  useEffect(() => {
    if (mode !== 'live' || !permissionsAsked || readLocalValue<boolean>('alertsAsked')) return;
    let live = true;
    alertsAllowed().then((ok) => { if (live && !ok && Platform.OS !== 'web') setAskAlerts(true); });
    return () => { live = false; };
  }, [mode, permissionsAsked]);
  const closeAlerts = () => { writeLocal('alertsAsked', true); setAskAlerts(false); };
  const now = useNow(active ? 1000 : 30_000);
  // Minute steps are enough for the week card; it need not redo its maths every second of a ride.
  const minute = Math.floor(now / 60_000);
  // 0 = this week, 1 = last week… Swipe the week card to go back.
  const [weekBack, setWeekBack] = useState(0);
  const firstRideAt = useMemo(() => rides.reduce((a, r) => Math.min(a, r.endedAt), Infinity), [rides]);
  const thisMonday = weekStart(minute * 60_000);
  const weekEnd = weekBack === 0 ? minute * 60_000 + 59_999 : thisMonday - (weekBack - 1) * 7 * 86_400_000 - 1;
  const week = useMemo(() => weekStats(rides, [me.id, mate.id], weekEnd, (id) => costByRide.get(id)), [rides, me.id, mate.id, weekEnd, costByRide]);
  const weekTitle = weekBack === 0 ? 'This week' : weekBack === 1 ? 'Last week'
    : `${new Date(weekStart(weekEnd)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date(weekEnd).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`;
  const canOlder = weekStart(weekEnd) > firstRideAt && weekBack < 52;

  // A rider who reinstalled asks to get their account back; the other rider approves here.
  const groupId = useBike((s) => s.groupId);
  const [reclaims, setReclaims] = useState<ReclaimRequest[]>([]);
  const [answering, setAnswering] = useState<string | null>(null);
  useEffect(() => {
    if (mode !== 'live' || !groupId) return;
    let live = true;
    const load = () => api.pendingReclaims(groupId).then((r) => { if (live) setReclaims(r); }).catch(() => undefined);
    load();
    const timer = setInterval(load, 20_000);
    return () => { live = false; clearInterval(timer); };
  }, [mode, groupId]);
  const answerReclaim = (r: ReclaimRequest, approve: boolean) => {
    const run = async () => {
      setAnswering(r.id);
      try {
        await api.answerReclaim(r.id, approve);
        setReclaims((list) => list.filter((x) => x.id !== r.id));
        if (approve) await useBike.getState().refresh();
      } catch (e) {
        notify('Could not answer', e instanceof Error ? e.message : 'Try again.');
      } finally {
        setAnswering(null);
      }
    };
    if (approve) confirm(`Is this really ${r.name}?`, `Their new phone gets all of ${r.name}'s rides, refills and payments. Approve only if you checked with them.`, 'Approve', run);
    else run();
  };

  // Nudge once: without a recovery code, deleting the app loses the account.
  const [backupNudge, setBackupNudge] = useState(false);
  useEffect(() => {
    if (mode !== 'live' || readLocalValue<boolean>('backupNudged')) return;
    let live = true;
    api.hasRecoveryCode().then((has) => { if (live && !has) setBackupNudge(true); }).catch(() => undefined);
    return () => { live = false; };
  }, [mode]);
  const closeBackupNudge = () => { writeLocal('backupNudged', true); setBackupNudge(false); };

  const lastRefill = useMemo(() => [...purchases].sort((a, b) => b.at - a.at)[0], [purchases]);

  const serviceLeft = service.intervalKm - useMemo(() => kmSince(rides, service.lastAt), [rides, service.lastAt]);

  const iAmRiding = active?.startedBy === meId;
  const otherRiding = !!active && !iAmRiding;
  const t = settlement.transfer;

  const startRide = async () => {
    setStarting(true);
    if (mode === 'live' && !(await ensureRidePermission().catch(() => false))) {
      setStarting(false);
      Alert.alert('Location is off', 'SplitRide needs your location to measure the ride. Turn it on in Settings → Apps → SplitRide → Permissions.');
      return;
    }
    const r = await useBike.getState().startRide();
    restartTracking();
    setStarting(false);
    if (r.ok) {
      if (Platform.OS !== 'web') Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => undefined);
      router.push('/ride/live');
    }
    else Alert.alert('Could not start', r.reason);
  };

  const shareInvite = () =>
    Share.share({ message: `Join my bike "${bike.name}" on SplitRide. Invite code: ${inviteCode}` }).catch(() => undefined);

  const imOnIt = async () => {
    setJoining(true);
    await useBike.getState().joinPartnerRide().catch((e) => Alert.alert('Could not join', e instanceof Error ? e.message : ''));
    setJoining(false);
  };

  const releaseStuck = () =>
    Alert.alert('Ride stuck?', `If ${nameOf(active!.startedBy)}'s phone stopped sending location for 30 minutes, you can close the ride using the route it saved.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Close ride', onPress: async () => { const err = await useBike.getState().releaseStaleRide(); if (err) Alert.alert('Not yet', err); } },
    ]);

  // One tap, no form: tells the partner this ride wasn't on the bike. They see it on the ride and can fix or delete it.
  const notBike = async (id: string) => {
    setApproving(`x-${id}`);
    try {
      await useBike.getState().flagRide(id, 'Not the bike');
      useToast.getState().show(`Marked as not the bike · ${mate.name} will see it`);
    } catch (e) {
      notify('Could not send', e instanceof Error ? e.message : 'Try again.');
    }
    setApproving(null);
  };
  const approvals = useMemo(() => rides.filter((r) => r.pendingFor === meId && !r.flag).sort((a, b) => b.startedAt - a.startedAt), [rides, meId]);
  const [approving, setApproving] = useState<string | null>(null);
  const approve = async (id: string) => {
    setApproving(id);
    try {
      await useBike.getState().approveRide(id);
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    } catch (e) {
      notify('Could not approve', e instanceof Error ? e.message : 'Try again.');
    }
    setApproving(null);
  };

  const reviewRides = useMemo(() => toReview.map((id) => rides.find((r) => r.id === id)).filter((r): r is NonNullable<typeof r> => !!r).sort((a, b) => b.startedAt - a.startedAt), [toReview, rides]);

  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={[styles.page, { paddingTop: insets.top + space.xs, paddingBottom: tabSpace }]} showsVerticalScrollIndicator={false}>
      <Stagger>
      <LargeHeader
        subtitle={`${greeting(now)}, ${me.name}`}
        title={bike.name}
        onTitlePress={() => setBikeMenu(true)}
        onTitleLongPress={() => setBikeMenu(true)}
        titleHint="Switch to another bike, or add one"
        trailing={
          <Pressable onPress={() => router.push('/profile')} accessibilityRole="button" accessibilityLabel="Profile, documents and settings" hitSlop={8}>
            <Avatar initial={me.initial} photo={me.photo} color={colors.rider.me} size={40} />
          </Pressable>
        }
      />

      <View style={styles.chips}>
        {active ? (
          <StatusChip state="live" label={`${active.riderIds.map(nameOf).join(' & ')} riding · ${formatDuration(now - active.startedAt)}`} />
        ) : (
          <StatusChip state="idle" label="Parked" />
        )}
        {low && <StatusChip state="warning" label="Low fuel" />}
        <Text variant="caption" tone="tertiary">{bike.plate}</Text>
      </View>

      {mode === 'live' && !hasPartner && (
        <Card style={{ gap: space.md }}>
          <View style={styles.balance}>
            <View style={[styles.inviteIcon, { backgroundColor: colors.brandSoft }]}><Icon name="person-add" size={20} color={colors.brand} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Invite your bike partner</Text>
              <Text variant="subhead" tone="secondary">They join with this code from their phone.</Text>
            </View>
          </View>
          <Text variant="title1" numeric align="center" style={{ letterSpacing: 4 }}>{inviteCode}</Text>
          <Button label="Share invite code" icon="share-outline" variant="tinted" size="md" onPress={shareInvite} />
        </Card>
      )}

      {autoBlocked && !active && (
        <Card onPress={() => router.push('/permissions')} style={{ gap: space.xs }}>
          <View style={styles.balance}>
            <View style={[styles.inviteIcon, { backgroundColor: colors.warningSoft }]}><Icon name="location" size={20} color={colors.warning} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Auto rides are paused</Text>
              <Text variant="subhead" tone="secondary">Set location to Allow all the time so rides start on their own.</Text>
            </View>
            <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
          </View>
        </Card>
      )}

      {battery.restricted && !autoBlocked && !active && (
        <Card style={{ gap: space.md }}>
          <View style={styles.balance}>
            <View style={[styles.inviteIcon, { backgroundColor: colors.warningSoft }]}><Icon name="battery-charging" size={20} color={colors.warning} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Battery saver can stop rides</Text>
              <Text variant="subhead" tone="secondary">Set SplitRide’s battery to Unrestricted so rides start on their own and keep every kilometre.</Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Button label="Fix it" size="md" variant="tinted" style={{ flex: 1 }} onPress={openBatterySettings} />
            <Button label="Later" size="md" variant="secondary" style={{ flex: 0.6 }} onPress={battery.snooze} />
          </View>
        </Card>
      )}

      {askAlerts && !trackingGap && (
        <Card style={{ gap: space.md }}>
          <View style={styles.balance}>
            <View style={[styles.inviteIcon, { backgroundColor: colors.brandSoft }]}><Icon name="notifications" size={20} color={colors.brand} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Turn on notifications</Text>
              <Text variant="subhead" tone="secondary">Know when a ride is saved, {hasPartner ? `${mate.name} adds petrol, ` : ''}or fuel runs low.</Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Button label="Turn on" size="md" variant="tinted" style={{ flex: 1 }} onPress={() => { askForAlerts().finally(closeAlerts); }} />
            <Button label="Not now" size="md" variant="secondary" style={{ flex: 0.6 }} onPress={closeAlerts} />
          </View>
        </Card>
      )}

      {trackingGap && !active && (
        <Card style={{ gap: space.md }}>
          <View style={styles.balance}>
            <View style={[styles.inviteIcon, { backgroundColor: colors.warningSoft }]}><Icon name="pause-circle" size={22} color={colors.warning} /></View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Tracking was off</Text>
              <Text variant="subhead" tone="secondary">
                {trackingGap.since
                  ? `The phone stopped SplitRide after ${formatClock(trackingGap.since)}${dayName(trackingGap.since, now) === 'Today' ? '' : `, ${dayName(trackingGap.since, now).replace(/^[TY]/, (c) => c.toLowerCase())}`}. It's back on now.`
                  : 'The phone stopped SplitRide in the background. It’s back on now.'}
              </Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Button label="Add a missed ride" size="md" variant="tinted" style={{ flex: 1 }} onPress={() => { useBike.getState().dismissGap(); router.push('/ride/add'); }} />
            <Button label="No rides" size="md" variant="secondary" style={{ flex: 0.6 }} onPress={() => useBike.getState().dismissGap()} />
          </View>
        </Card>
      )}

      {reclaims.map((r) => (
        <Card key={r.id} style={{ gap: space.md }}>
          <View style={styles.balance}>
            <Icon name="refresh-circle" size={28} color={colors.brand} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">{`Restore ${r.name}'s account?`}</Text>
              <Text variant="footnote" tone="secondary">
                Someone reinstalled SplitRide and says they are {r.name}. Approve only if it is really them.
              </Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Button label="Approve" icon="checkmark" size="md" style={{ flex: 1 }} loading={answering === r.id} onPress={() => answerReclaim(r, true)} />
            <Button label="Decline" size="md" variant="secondary" style={{ flex: 1 }} disabled={answering === r.id} onPress={() => answerReclaim(r, false)} />
          </View>
        </Card>
      ))}

      {backupNudge && (
        <Card style={{ gap: space.md }}>
          <View style={styles.balance}>
            <Icon name="shield-outline" size={26} color={colors.warning} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Back up your account</Text>
              <Text variant="footnote" tone="secondary">If you delete the app, a recovery code brings back all your rides and refills.</Text>
            </View>
          </View>
          <View style={styles.actions}>
            <Button label="Make a code" size="md" variant="tinted" style={{ flex: 1 }} onPress={() => { closeBackupNudge(); router.push('/settings'); }} />
            <Button label="Later" size="md" variant="secondary" style={{ flex: 0.6 }} onPress={closeBackupNudge} />
          </View>
        </Card>
      )}

      {approvals.length > 0 && (
        <Card style={{ gap: space.md }}>
          <View style={{ gap: 2 }}>
            <Text variant="subhead" tone="secondary">{approvals.length === 1 ? 'Needs your OK' : `${approvals.length} rides need your OK`}</Text>
            <Text variant="footnote" tone="tertiary">{mate.name} changed what you pay. Approve it, or say it wasn’t the bike.</Text>
          </View>
          {approvals.slice(0, 2).map((r, i) => (
            <View key={r.id} style={[{ gap: space.sm }, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.separator, paddingTop: space.md }]}>
              <Pressable onPress={() => router.push({ pathname: '/ride/[id]', params: { id: r.id } })} accessibilityRole="button" style={styles.balance}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="headline" numeric>{formatKm(r.distanceKm)} km · {r.riderIds.length > 1 ? 'together' : 'charged to you'}</Text>
                  <Text variant="footnote" tone="secondary" numeric>
                    {dayName(r.startedAt, now)} · {formatClockRange(r.startedAt, r.endedAt)}{r.source === 'entered' ? ' · added by hand' : ''}
                  </Text>
                  {r.note ? <Text variant="footnote" tone="tertiary" numberOfLines={1}>“{r.note}”</Text> : null}
                </View>
                <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
              </Pressable>
              <View style={styles.actions}>
                <Button label="Approve" size="md" style={{ flex: 1 }} loading={approving === r.id} onPress={() => approve(r.id)} />
                <Button label="Not the bike" size="md" variant="secondary" style={{ flex: 1 }} loading={approving === `x-${r.id}`} onPress={() => notBike(r.id)} />
              </View>
            </View>
          ))}
        </Card>
      )}

      {reviewRides.length > 0 && (
        <ReviewRides rides={reviewRides} meId={meId} mate={mate} hasPartner={hasPartner && mate.id !== PENDING_PARTNER} />
      )}

      {/* Range + tank */}
      <Card style={{ gap: space.lg }}>
        <View>
          <Text variant="subhead" tone="secondary">Estimated range</Text>
          <View style={styles.heroRow}>
            <Text variant="hero" numeric color={low ? colors.warning : colors.text}>{Math.round(range)}</Text>
            <Text variant="title2" tone="secondary" style={{ marginBottom: 9 }}>km</Text>
          </View>
          <Text variant="footnote" tone="secondary" numeric>
            {inv.litres.toFixed(2)} L in tank · {settings.kmPerLitre} km/L
          </Text>
        </View>

        {purchases.length === 0 && (
          <View style={[styles.alert, { backgroundColor: colors.brandSoft }]}>
            <Icon name="water" size={18} color={colors.brand} />
            <Text variant="footnote" style={{ flex: 1 }} color={colors.brand}>
              Fill the tank and add it with Refuel. The range and split start from there.
            </Text>
          </View>
        )}

        {low && (
          <View style={[styles.alert, { backgroundColor: colors.warningSoft }]}>
            <Icon name="warning" size={18} color={colors.warning} />
            <Text variant="footnote" style={{ flex: 1 }} color={colors.warning}>
              Below your {settings.lowFuelKm} km pump distance. Refuel before the next long ride.
            </Text>
            <Pressable onPress={openPetrolPumps} hitSlop={8} accessibilityRole="button" accessibilityLabel="Find the nearest petrol pump in Google Maps"
              style={({ pressed }) => [styles.pumpBtn, { backgroundColor: colors.warning, opacity: pressed ? 0.8 : 1 }]}>
              <Icon name="navigate" size={13} color="#FFFFFF" />
              <Text variant="caption" color="#FFFFFF" style={{ fontFamily: fonts.semibold }}>Nearest pump</Text>
            </Pressable>
          </View>
        )}

        <View style={{ gap: space.xs }}>
          <TankBar
            warning={low}
            leftLitres={inv.litres}
            segments={[
              { key: 'me', label: me.name, litres: tank.me, color: colors.rider.me },
              { key: 'mate', label: mate.name, litres: tank.mate, color: colors.rider.mate },
              { key: 'together', label: 'Together', litres: tank.together, color: colors.rider.together },
            ]}
          />
          {lastRefill && (
            <Text variant="caption" tone="tertiary" numeric>
              Since the {formatRupees(lastRefill.amount)} refill on {new Date(lastRefill.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}
            </Text>
          )}
        </View>

        {iAmRiding ? (
          <Button label={`Return to ride · ${formatKm(active!.distanceM / 1000)} km`} icon="navigate" onPress={() => router.push('/ride/live')} />
        ) : otherRiding ? (
          <View style={{ gap: space.sm }}>
            <View style={[styles.alert, { backgroundColor: colors.fill }]}>
              <Icon name="lock-closed" size={16} color={colors.textSecondary} />
              <Text variant="footnote" tone="secondary" style={{ flex: 1 }}>
                {active!.riderIds.map(nameOf).join(' & ')} {active!.riderIds.length > 1 ? 'are' : 'is'} on the bike. You can start once the ride ends.
              </Text>
            </View>
            {mode === 'live' && !active!.riderIds.includes(meId) && (
              <Button label={`I'm on it too · split 50/50`} icon="people" variant="tinted" size="md" loading={joining} onPress={imOnIt} />
            )}
            <Button label="Add Petrol" icon="add" variant="secondary" onPress={() => router.push('/fuel/add')} />
            {mode === 'live' && (
              <Button label="Ride stuck? Close it" variant="plain" size="sm" onPress={releaseStuck} />
            )}
          </View>
        ) : (
          <View style={styles.actions}>
            <Button label="Start Ride" icon="play" onPress={startRide} loading={starting} style={{ flex: 1.35 }} accessibilityHint="Starts GPS tracking for your ride" />
            <Button label="Refuel" icon="add" variant="secondary" onPress={() => router.push('/fuel/add')} style={{ flex: 1 }} accessibilityHint="Add a petrol purchase" />
          </View>
        )}
      </Card>

      {parking && !active && (
        <ParkingCard spot={parking} places={places} now={now} byName={parking.by ? (parking.by === meId ? 'you' : personName(parking.by)) : null} />
      )}

      {!active && <Attention />}

      {serviceLeft <= 150 && !active && (
        <Card onPress={() => router.push('/fuel')} style={styles.balance}>
          <View style={[styles.inviteIcon, { backgroundColor: colors.warningSoft }]}><Icon name="construct" size={20} color={colors.warning} /></View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="headline">{serviceLeft > 0 ? `Service in ${Math.round(serviceLeft)} km` : 'Service due'}</Text>
            <Text variant="subhead" tone="secondary">Every {service.intervalKm.toLocaleString('en-IN')} km. Mark it done in Fuel once serviced.</Text>
          </View>
          <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
        </Card>
      )}

      {/* This week */}
      {rides.length > 0 && (
        <WeekCard
          week={week}
          title={weekTitle}
          onOlder={canOlder ? () => setWeekBack((w) => w + 1) : undefined}
          onNewer={weekBack > 0 ? () => setWeekBack((w) => w - 1) : undefined}
          todayIndex={weekBack > 0 ? 6 : Math.min(6, Math.floor((now - weekStart(now)) / 86_400_000))}
          people={hasPartner ? [{ id: me.id, name: me.name, color: colors.rider.me }, { id: mate.id, name: mate.name, color: colors.rider.mate }] : [{ id: me.id, name: me.name, color: colors.rider.me }]}
          onPress={() => router.push('/report')}
        />
      )}

      {/* Balance */}
      <Card onPress={() => router.push('/money')} style={styles.balance}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="subhead" tone="secondary">{t ? (t.from === meId ? `You owe ${nameOf(t.to)}` : `${nameOf(t.from)} owes you`) : 'Petrol money'}</Text>
          <Text variant="title1" numeric color={t ? (t.from === meId ? colors.danger : colors.brand) : colors.text}>{t ? formatRupees(t.amount) : 'All settled'}</Text>
          <Text variant="caption" tone="tertiary">Paid vs. fuel actually used</Text>
        </View>
        <Icon name="chevron-forward" size={18} color={colors.textTertiary} />
      </Card>

      {mode === 'preview' && <View style={styles.preview}>
        <Text variant="caption" tone="tertiary" align="center">Design preview · sample data</Text>
        {!iAmRiding && (
          <Pressable hitSlop={8} accessibilityRole="button" onPress={() => (active ? useBike.setState({ active: null }) : useBike.setState({ active: { id: `sim-${Date.now()}`, riderIds: [mate.id], startedBy: mate.id, startedAt: Date.now(), source: 'manual', route: [], distanceM: 0, lastAccuracy: null, rejected: 0, badStreak: 0, uploaded: 0 } }))}>
            <Text variant="caption" tone="brand" align="center">{active ? `End ${mate.name}'s simulated ride` : `Simulate ${mate.name} riding`}</Text>
          </Pressable>
        )}
      </View>}
      </Stagger>
      <BikeMenu open={bikeMenu} onClose={() => setBikeMenu(false)} top={insets.top + 96} />
    </ScrollView>
  );
}


const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, paddingBottom: space.xxxl, gap: space.lg },
  chips: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: -space.md },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: 2 },
  alert: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: 12 },
  actions: { flexDirection: 'row', gap: space.sm },
  balance: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  preview: { gap: space.xs, paddingTop: space.xs },
  pumpBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  inviteIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
