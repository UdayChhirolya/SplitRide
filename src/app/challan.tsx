import { router } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView as RNWebView, type WebViewMessageEvent } from 'react-native-webview';

import { useBikeView } from '@/hooks/useBikeView';
import { radius, space, useTheme } from '@/theme';
import { Button, Icon, NavBar, Text } from '@/ui';

// The library's class typings don't fit React 19's JSX types; the props are checked by hand here.
const WebView = RNWebView as unknown as React.ComponentType<Record<string, unknown> & { ref?: React.Ref<{ injectJavaScript: (js: string) => void }> }>;

const URL = 'https://echallan.parivahan.gov.in/index/accused-challan';

/**
 * Challan check on the government's own eChallan site, inside the app. The
 * bike's number is filled in and "Vehicle number" picked; the site asks for a
 * captcha, which only a person can type. Once all 6 letters are typed, the
 * search runs by itself. Nothing is sent anywhere else.
 */
export default function Challan() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { bike } = useBikeView();
  const plate = useMemo(() => bike.plate.replace(/[^0-9a-z]/gi, '').toUpperCase(), [bike.plate]);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const web = useRef<{ injectJavaScript: (js: string) => void }>(null);

  // Runs inside the site's page: pick "Vehicle number", fill it, focus the captcha,
  // and search once the person has typed the 6-letter captcha.
  const fill = `
    (function () {
      var plate = ${JSON.stringify(plate)};
      function set(el, v) {
        var d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        d.set.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      var tries = 0;
      var t = setInterval(function () {
        tries++;
        var radio = document.getElementById('rc_number_new');
        var rc = document.getElementById('rc_no');
        var cap = document.getElementById('captcha');
        if (!radio || !rc || !cap) { if (tries > 60) clearInterval(t); return; }
        clearInterval(t);
        radio.click();
        setTimeout(function () {
          set(rc, plate);
          cap.scrollIntoView({ block: 'center' });
          cap.focus();
          if (!cap.__splitride) {
            cap.__splitride = true;
            cap.addEventListener('input', function () {
              if ((cap.value || '').length === 6) {
                var b = document.getElementById('btnSearch');
                if (b) setTimeout(function () { b.click(); }, 250);
              }
            });
          }
          window.ReactNativeWebView && window.ReactNativeWebView.postMessage('ready');
        }, 300);
      }, 250);
    })();
    true;
  `;

  if (!plate) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <NavBar title="Challan check" back="Back" />
        <View style={styles.empty}>
          <Icon name="card-outline" size={40} color={colors.textTertiary} />
          <Text variant="title3" align="center">Add the bike’s number first</Text>
          <Text variant="footnote" tone="secondary" align="center">The number plate is used to look up challans on the government’s eChallan site.</Text>
          <Button label="Add number plate" size="md" onPress={() => router.push('/settings')} />
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Challan check" back="Back" right={
        <Pressable onPress={() => Linking.openURL(URL)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Open in browser">
          <Icon name="open-outline" size={20} color={colors.brand} />
        </Pressable>
      } />
      <View style={[styles.hint, { backgroundColor: colors.brandSoft }]}>
        <Icon name={ready ? 'checkmark-circle' : 'hourglass-outline'} size={16} color={colors.brand} />
        <Text variant="footnote" style={{ flex: 1 }}>
          {ready ? <><Text variant="footnote" style={{ fontFamily: 'Inter_600SemiBold' }}>{plate}</Text> is filled in. Type the captcha you see; the search runs by itself.</> : `Opening eChallan (Parivahan) for ${plate}…`}
        </Text>
      </View>
      <View style={{ flex: 1 }}>
        <WebView
          ref={web}
          source={{ uri: URL }}
          injectedJavaScript={fill}
          onLoadEnd={() => { setLoading(false); web.current?.injectJavaScript(fill); }}
          onMessage={(e: WebViewMessageEvent) => { if (e.nativeEvent.data === 'ready') setReady(true); }}
          javaScriptEnabled
          domStorageEnabled
          setSupportMultipleWindows={false}
          style={{ flex: 1, backgroundColor: colors.background }}
        />
        {loading && <View style={[StyleSheet.absoluteFill, styles.loading]}><ActivityIndicator color={colors.brand} /></View>}
      </View>
      <Text variant="caption" tone="tertiary" align="center" style={{ paddingBottom: insets.bottom + 6, paddingHorizontal: space.lg }}>
        This is the government site, opened inside SplitRide. Payments happen on it directly.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  hint: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginHorizontal: space.lg, marginBottom: space.sm, padding: space.sm, borderRadius: radius.md },
  loading: { alignItems: 'center', justifyContent: 'center' },
});
