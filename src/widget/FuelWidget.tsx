import { FlexWidget, TextWidget } from 'react-native-android-widget';

/** What the home screen widget shows. Saved on the phone so it draws instantly. */
export type FuelSnapshot = { groupId: string; bike: string; litres: number; km: number; lowKm: number; tank: number; at: number };

const LIGHT = { bg: '#F7F7F5', card: '#FFFFFF', text: '#171918', sub: '#6F756E', track: '#E6E8E3', brand: '#1F7A4D', low: '#B26B00', lowSoft: '#FBEBD2' } as const;
const DARK = { bg: '#161817', card: '#1F2220', text: '#F2F3F1', sub: '#9BA39A', track: '#2E322F', brand: '#5FBF8A', low: '#E5A24A', lowSoft: '#3A2D1A' } as const;

const time = (ts: number) => new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

/**
 * Fuel left, at a glance: range in km (big), litres in the tank, and a tank
 * bar. Turns amber when the range is at or below the bike's low-fuel km.
 */
export function FuelWidget({ s, dark = false, width = 250 }: { s: FuelSnapshot | null; dark?: boolean; width?: number }) {
  const c = dark ? DARK : LIGHT;
  const compact = width < 200;
  if (!s) {
    return (
      <FlexWidget clickAction="OPEN_APP" style={{ height: 'match_parent', width: 'match_parent', backgroundColor: c.bg, borderRadius: 24, padding: 16, justifyContent: 'center' }}>
        <TextWidget text="SplitRide" style={{ fontSize: 13, fontFamily: 'Inter_600SemiBold', color: c.sub }} />
        <TextWidget text="Open the app once to show fuel here" style={{ fontSize: 15, fontFamily: 'Inter_600SemiBold', color: c.text, marginTop: 4 }} />
      </FlexWidget>
    );
  }
  const low = s.km <= s.lowKm;
  const accent = low ? c.low : c.brand;
  const pct = Math.max(0, Math.min(100, Math.round((s.litres / Math.max(s.tank, 0.1)) * 100)));
  const fill = Math.max(pct, s.litres > 0 ? 3 : 0);
  return (
    <FlexWidget
      clickAction="OPEN_APP"
      style={{ height: 'match_parent', width: 'match_parent', backgroundColor: c.bg, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'column', justifyContent: 'space-between' }}
    >
      <FlexWidget style={{ flexDirection: 'row', alignItems: 'center', width: 'match_parent' }}>
        <FlexWidget style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: accent, marginRight: 6 }} />
        <TextWidget text={low ? 'Low fuel' : s.bike} truncate="END" maxLines={1} style={{ fontSize: 13, fontFamily: 'Inter_600SemiBold', color: low ? c.low : c.sub }} />
      </FlexWidget>

      <FlexWidget style={{ flexDirection: 'column' }}>
        <FlexWidget style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
          <TextWidget text={String(Math.round(s.km))} style={{ fontSize: compact ? 34 : 40, fontFamily: 'Inter_700Bold', color: low ? c.low : c.text, letterSpacing: -1 }} />
          <TextWidget text=" km left" style={{ fontSize: 15, fontFamily: 'Inter_600SemiBold', color: c.sub, marginBottom: compact ? 5 : 7 }} />
        </FlexWidget>
        <TextWidget text={`${s.litres.toFixed(2)} L in tank${compact ? '' : ` · ${s.bike}`}`} truncate="END" maxLines={1} style={{ fontSize: 13, fontFamily: 'Inter_500Medium', color: c.sub }} />
      </FlexWidget>

      <FlexWidget style={{ flexDirection: 'column', width: 'match_parent' }}>
        <FlexWidget style={{ flexDirection: 'row', width: 'match_parent', height: 6, borderRadius: 3, backgroundColor: c.track }}>
          {fill > 0 ? <FlexWidget style={{ flex: fill, height: 6, borderRadius: 3, backgroundColor: accent }} /> : <FlexWidget style={{ width: 0, height: 6 }} />}
          <FlexWidget style={{ flex: Math.max(1, 100 - fill), height: 6 }} />
        </FlexWidget>
        <TextWidget text={`Updated ${time(s.at)}`} style={{ fontSize: 11, fontFamily: 'Inter_500Medium', color: c.sub, marginTop: 6 }} />
      </FlexWidget>
    </FlexWidget>
  );
}
