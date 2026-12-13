import { useEffect, useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { isLocalPath, localCopy } from '@/lib/files';
import { radius, space, useTheme } from '@/theme';
import { Card } from './Card';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

/** A titled group of rows inside one inset card. */
export function ListSection({ title, action, onAction, footer, children }: { title?: string; action?: string; onAction?: () => void; footer?: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.xs }}>
      {title ? (
        <View style={styles.head}>
          <Text variant="title3">{title}</Text>
          {action ? (
            <Pressable onPress={onAction} hitSlop={12} accessibilityRole="button">
              <Text variant="subhead" tone="brand">{action}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <Card padded={false} style={{ paddingHorizontal: space.md, overflow: 'hidden' }}>{children}</Card>
      {footer ? <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: space.xs }}>{footer}</Text> : null}
    </View>
  );
}

export function ListRow({ leading, title, titleColor, subtitle, value, valueCaption, valueColor, onPress, chevron, last, trailing }: {
  leading?: ReactNode;
  title: string;
  titleColor?: string;
  subtitle?: string;
  value?: string;
  valueCaption?: string;
  valueColor?: string;
  onPress?: () => void;
  chevron?: boolean;
  last?: boolean;
  trailing?: ReactNode;
}) {
  const { colors } = useTheme();
  const body = (
    <View style={styles.row}>
      {leading}
      <View style={[styles.main, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border }]}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="callout" numberOfLines={1} color={titleColor}>{title}</Text>
          {subtitle ? <Text variant="footnote" tone="secondary" numberOfLines={1}>{subtitle}</Text> : null}
        </View>
        {value ? (
          <View style={{ alignItems: 'flex-end', gap: 2 }}>
            <Text variant="headline" numeric color={valueColor}>{value}</Text>
            {valueCaption ? <Text variant="caption" tone="secondary" numeric>{valueCaption}</Text> : null}
          </View>
        ) : null}
        {trailing}
        {chevron && <Icon name="chevron-forward" size={16} color={colors.textTertiary} />}
      </View>
    </View>
  );
  if (!onPress) return body;
  return <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>{body}</Pressable>;
}

/** Rounded-square icon tile, the leading element of a row. */
export function IconTile({ icon, color, size = 32 }: { icon: IconName; color: string; size?: number }) {
  return (
    <View style={{ width: size, height: size, borderRadius: radius.sm, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={icon} size={size * 0.55} color="#FFFFFF" />
    </View>
  );
}

/** A rider's initial on their colour, or their photo when they have set one. */
export function Avatar({ initial, color, size = 32, photo }: { initial: string; color: string; size?: number; photo?: string }) {
  const uri = usePhoto(photo);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      <Text variant="subhead" color="#FFFFFF" style={{ fontFamily: 'Inter_700Bold', fontSize: size * 0.42 }}>{initial}</Text>
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} accessibilityIgnoresInvertColors fadeDuration={120} /> : null}
    </View>
  );
}

/** A photo's local file: kept on the phone after the first download, so it shows offline. */
function usePhoto(photo?: string) {
  const [state, setState] = useState<{ key?: string; uri?: string }>({});
  useEffect(() => {
    if (!photo) return;
    if (isLocalPath(photo)) return;
    let alive = true;
    localCopy(photo).then((uri) => alive && setState({ key: photo, uri })).catch(() => undefined);
    return () => { alive = false; };
  }, [photo]);
  if (!photo) return undefined;
  if (isLocalPath(photo)) return photo;
  return state.key === photo ? state.uri : undefined;
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingHorizontal: space.xxs, marginTop: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 60 },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'stretch', paddingVertical: space.sm },
});
