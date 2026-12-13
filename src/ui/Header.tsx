import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** Large-title screen header with an optional trailing control. */
/** With onTitlePress the title becomes a menu button (e.g. switch bike), marked by a chevron. */
export function LargeHeader({ title, subtitle, trailing, onTitlePress, onTitleLongPress, titleHint }: { title: string; subtitle?: string; trailing?: ReactNode; onTitlePress?: () => void; onTitleLongPress?: () => void; titleHint?: string }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingTop: space.md, paddingBottom: space.xxs }}>
      <View style={{ flex: 1, gap: 2 }}>
        {subtitle ? <Text variant="subhead" tone="secondary">{subtitle}</Text> : null}
        {onTitlePress ? (
          <Pressable onPress={onTitlePress} onLongPress={onTitleLongPress} delayLongPress={280} accessibilityRole="button" accessibilityHint={titleHint} hitSlop={6}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', opacity: pressed ? 0.55 : 1 })}>
            <Text variant="largeTitle" accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1 }}>{title}</Text>
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: colors.fill, alignItems: 'center', justifyContent: 'center', marginTop: 4 }}>
              <Icon name="chevron-down" size={15} color={colors.textSecondary} />
            </View>
          </Pressable>
        ) : (
          <Text variant="largeTitle" accessibilityRole="header">{title}</Text>
        )}
      </View>
      {trailing}
    </View>
  );
}
