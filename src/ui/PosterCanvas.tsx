import { View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import type { Line } from '@/domain/explore';
import { fonts } from '@/theme';
import { StoryBackground, StorySignature, type StoryTemplate } from './StoryCanvas';
import { Text } from './Text';

export type PosterSpec = {
  template: StoryTemplate;
  color: string;
  city: string;
  since: string;
  lines: Line[];
  km: string;
  rides: number;
  areas: number;
};

/** Points a little way in from both ends, so one trip out of town doesn't shrink the city. */
function quantile(sorted: number[], q: number) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
}

/**
 * "My city, ridden": every road the rider has been on, glowing on one 9:16
 * poster. Sized from the width like the ride story.
 */
export function PosterCanvas({ spec, width }: { spec: PosterSpec; width: number }) {
  const u = width / 100;
  const height = (width * 16) / 9;
  const light = spec.template === 'paper';
  const ink = light ? '#10231A' : '#FFFFFF';
  const soft = light ? 'rgba(16,35,26,0.55)' : 'rgba(255,255,255,0.66)';
  const glow = !light;

  const top = height * 0.25, artH = height * 0.47, side = u * 6;
  let paths: string[] = [];
  const all = spec.lines.flatMap((l) => l.pts);
  if (all.length > 1) {
    const lats = all.map((p) => p[0]).sort((a, b) => a - b);
    const lngs = all.map((p) => p[1]).sort((a, b) => a - b);
    const lat0 = quantile(lats, 0.5), k = Math.cos((lat0 * Math.PI) / 180);
    let minLat = quantile(lats, 0.03), maxLat = quantile(lats, 0.97), minLng = quantile(lngs, 0.03), maxLng = quantile(lngs, 0.97);
    const padLat = (maxLat - minLat) * 0.08 || 0.005, padLng = (maxLng - minLng) * 0.08 || 0.005;
    minLat -= padLat; maxLat += padLat; minLng -= padLng; maxLng += padLng;
    const sw = (maxLng - minLng) * k, sh = maxLat - minLat;
    const w = width - side * 2;
    const scale = Math.min(w / sw, artH / sh);
    const ox = side + (w - sw * scale) / 2, oy = top + (artH - sh * scale) / 2;
    const X = (lng: number) => ox + (lng - minLng) * k * scale;
    const Y = (lat: number) => oy + (maxLat - lat) * scale;
    paths = spec.lines.map((l) => {
      const step = Math.max(1, Math.ceil(l.pts.length / 300));
      let d = '';
      let prev: [number, number] | null = null;
      l.pts.forEach((p, i) => {
        if (i % step && i !== l.pts.length - 1) return;
        // A long jump is a GPS gap, not a road: lift the pen.
        const jump = prev && (Math.abs(p[0] - prev[0]) > 0.02 || Math.abs(p[1] - prev[1]) > 0.02);
        d += `${!prev || jump ? 'M' : 'L'}${X(p[1]).toFixed(1)},${Y(p[0]).toFixed(1)} `;
        prev = p;
      });
      return d;
    }).filter(Boolean);
  }

  return (
    <View style={{ width, height, overflow: 'hidden' }} collapsable={false}>
      <StoryBackground spec={{ template: spec.template }} width={width} height={height} />
      <Svg width={width} height={height} style={{ position: 'absolute', left: 0, top: 0 }}>
        {glow && (
          <G stroke={spec.color} strokeOpacity={0.12} strokeWidth={u * 2.4} fill="none" strokeLinecap="round" strokeLinejoin="round">
            {paths.map((d, i) => <Path key={i} d={d} />)}
          </G>
        )}
        <G stroke={spec.color} strokeOpacity={light ? 0.85 : 0.95} strokeWidth={u * 0.55} fill="none" strokeLinecap="round" strokeLinejoin="round">
          {paths.map((d, i) => <Path key={i} d={d} />)}
        </G>
      </Svg>

      <View style={{ position: 'absolute', left: u * 8, right: u * 8, top: u * 10 }}>
        <Text style={{ fontFamily: fonts.semibold, fontSize: u * 3.1, lineHeight: u * 4.2, letterSpacing: u * 0.35, color: soft }}>{`MY CITY, RIDDEN · SINCE ${spec.since.toUpperCase()}`}</Text>
        <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontFamily: fonts.bold, fontSize: u * 13, lineHeight: u * 15, letterSpacing: -u * 0.5, color: ink, marginTop: u * 1.2 }}>{spec.city || 'My city'}</Text>
      </View>

      <View style={{ position: 'absolute', left: u * 8, right: u * 8, bottom: u * 9 }}>
        <View style={{ flexDirection: 'row' }}>
          {[
            { v: spec.km, unit: 'km', label: 'Roads' },
            { v: `${spec.rides}`, unit: '', label: spec.rides === 1 ? 'Ride' : 'Rides' },
            { v: `${spec.areas}`, unit: 'km²', label: 'Areas' },
          ].map((s) => (
            <View key={s.label} style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: u * 8, lineHeight: u * 9.6, color: ink, fontVariant: ['tabular-nums'] }}>
                {s.v}{s.unit ? <Text style={{ fontFamily: fonts.semibold, fontSize: u * 3.4, color: soft }}>{` ${s.unit}`}</Text> : null}
              </Text>
              <Text style={{ fontFamily: fonts.semibold, fontSize: u * 2.7, letterSpacing: u * 0.3, color: soft }}>{s.label.toUpperCase()}</Text>
            </View>
          ))}
        </View>
        <StorySignature u={u} light={light} style={{ marginTop: u * 7 }} />
      </View>
    </View>
  );
}
