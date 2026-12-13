import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { fonts, radius, space, useTheme } from '@/theme';
import { Text } from './Text';

/** Form field with a quiet label, a unit suffix and an optional hint/error line. */
export function NumberField({ label, prefix, suffix, hint, error, large, style, ...rest }: TextInputProps & { label: string; prefix?: string; suffix?: string; hint?: string; error?: string; large?: boolean }) {
    const { colors } = useTheme();
    return (
      <View style={{ gap: space.xs }}>
        <Text variant="footnote" tone="secondary">{label}</Text>
        <View style={[styles.box, { backgroundColor: colors.surface, borderColor: error ? colors.danger : colors.border }, large && styles.large]}>
          {prefix ? <Text variant={large ? 'display' : 'title3'} tone="tertiary" style={styles.affix}>{prefix}</Text> : null}
          <TextInput
            keyboardType="decimal-pad"
            placeholderTextColor={colors.textTertiary}
            selectionColor={colors.brand}
            style={[
              styles.input,
              { color: colors.text, fontFamily: fonts.semibold, fontSize: large ? 48 : 20, letterSpacing: large ? -1.6 : -0.3, fontVariant: ['tabular-nums'] },
              style,
            ]}
            {...rest}
          />
          {suffix ? <Text variant="callout" tone="secondary">{suffix}</Text> : null}
        </View>
        {error ? <Text variant="footnote" tone="danger">{error}</Text> : hint ? <Text variant="footnote" tone="secondary" numeric>{hint}</Text> : null}
      </View>
    );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, height: 56, gap: space.xs },
  large: { height: 84, borderWidth: 0, paddingHorizontal: 0, backgroundColor: 'transparent' },
  affix: { marginRight: -2 },
  input: { flex: 1, minWidth: 0, padding: 0, outlineStyle: 'none' } as never,
});

/** Same field for plain text (names, codes). */
export function TextField(props: Parameters<typeof NumberField>[0]) {
  return <NumberField keyboardType="default" autoCorrect={false} {...props} />;
}
