import { Pressable, StyleSheet, View } from 'react-native';
import { formatClockRange, formatDuration, formatKm, formatRupees } from '@/domain/format';
import type { CompletedRide, Member } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Avatar } from './List';
import { Text } from './Text';

type Tone = 'hand' | 'warning' | 'danger' | 'neutral' | 'brand';

/** Small status label: "By hand", "Needs your OK", "Objected". */
export function Badge({ label, tone, icon }: { label: string; tone: Tone; icon?: IconName }) {
  const { colors } = useTheme();
  const fg = tone === 'brand' ? colors.brand : tone === 'hand' ? colors.hand : tone === 'warning' ? colors.warning : tone === 'danger' ? colors.danger : colors.textSecondary;
  const bg = tone === 'brand' ? colors.brandSoft : tone === 'hand' ? colors.handSoft : tone === 'warning' ? colors.warningSoft : tone === 'danger' ? colors.dangerSoft : colors.fill;
  return (
    <View style={[styles.badge, { backgroundColor: tone === 'hand' ? 'transparent' : bg, borderColor: tone === 'hand' ? fg : 'transparent' }]}>
      {icon ? <Icon name={icon} size={11} color={fg} /> : null}
      <Text variant="caption" color={fg} style={styles.badgeText}>{label}</Text>
    </View>
  );
}

/** The labels a ride carries, from the viewer's side. */
export function rideBadges(r: Pick<CompletedRide, 'source' | 'pendingFor' | 'flag'>, meId: string, mateName: string) {
  const out: { label: string; tone: Tone; icon: IconName }[] = [];
  if (r.flag) out.push({ label: r.flag.by === meId ? 'You objected' : `${mateName} objected`, tone: 'danger', icon: 'flag' });
  if (r.pendingFor) out.push(r.pendingFor === meId
    ? { label: 'Needs your OK', tone: 'warning', icon: 'time' }
    : { label: `Waiting for ${mateName}`, tone: 'warning', icon: 'time-outline' });
  if (r.source === 'entered') out.push({ label: 'By hand', tone: 'hand', icon: 'create-outline' });
  return out;
}

/**
 * One ride in a list. Rides added by hand keep the same layout but carry a
 * thin bronze mark on the edge, a faint warm tint and a pencil on the avatar,
 * so they can be told apart at a glance without shouting.
 */
export function RideRow({ ride, me, mate, meId, color, cost, last, onPress }: {
  ride: CompletedRide; me: Member; mate: Member; meId: string; color: string; cost?: number; last?: boolean; onPress?: () => void;
}) {
  const { colors } = useTheme();
  const hand = ride.source === 'entered';
  const together = ride.riderIds.length > 1;
  const who = together ? 'Together' : ride.riderIds[0] === meId ? me.name : mate.name;
  const badges = rideBadges(ride, meId, mate.name);
  const title = ride.from && ride.to ? `${ride.from} → ${ride.to}` : ride.from ? `From ${ride.from}` : ride.to ? `To ${ride.to}` : together ? 'Ride together' : `${who}'s ride`;
  const sub = `${formatClockRange(ride.startedAt, ride.endedAt)} · ${formatDuration(ride.endedAt - ride.startedAt)}${ride.from || ride.to ? ` · ${who}` : ''}`;

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${title}, ${formatKm(ride.distanceKm)} km${hand ? ', added by hand' : ''}${badges.filter((b) => b.tone !== 'hand').map((b) => `, ${b.label}`).join('')}`}
      style={({ pressed }) => [styles.wrap, hand && { backgroundColor: colors.handSoft }, pressed && { opacity: 0.6 }]}
    >
      {hand && <View style={[styles.mark, { backgroundColor: colors.hand }]} />}
      <View>
        <Avatar initial={together ? '2' : ride.riderIds[0] === meId ? me.initial : mate.initial} color={color} />
        {hand && (
          <View style={[styles.pencil, { backgroundColor: colors.surface, borderColor: colors.hand }]}>
            <Icon name="create" size={8} color={colors.hand} />
          </View>
        )}
      </View>
      <View style={[styles.main, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="callout" numberOfLines={1}>{title}</Text>
          <Text variant="footnote" tone="secondary" numberOfLines={1} numeric>{sub}</Text>
          {badges.length > 0 && (
            <View style={styles.badges}>
              {badges.map((b) => <Badge key={b.label} {...b} />)}
            </View>
          )}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 2 }}>
          <Text variant="headline" numeric>{formatKm(ride.distanceKm)} km</Text>
          {cost != null ? <Text variant="caption" tone="secondary" numeric>{formatRupees(cost, true)}</Text> : null}
        </View>
        {onPress && <Icon name="chevron-forward" size={16} color={colors.textTertiary} />}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 64, marginHorizontal: -space.md, paddingHorizontal: space.md },
  mark: { position: 'absolute', left: 0, top: 12, bottom: 12, width: 3, borderTopRightRadius: 3, borderBottomRightRadius: 3 },
  pencil: { position: 'absolute', right: -3, bottom: -3, width: 16, height: 16, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'stretch', paddingVertical: space.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 3, height: 20, paddingHorizontal: 7, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  badgeText: { fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14 },
});
