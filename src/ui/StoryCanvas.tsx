import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg';
import type { GpsPoint } from '@/domain/geo';
import { fonts } from '@/theme';
import { Logo } from './Logo';
import { RouteMap } from './RouteMap';
import { Text } from './Text';

const BIKE = require('../../assets/ride-bike.png');

export type StoryTemplate = 'night' | 'photo' | 'sticker' | 'paper' | 'map' | 'forest' | 'sunset';
export type StoryStat = { key: string; label: string; value: string; unit?: string };

export const STORY_TEMPLATES: { id: StoryTemplate; label: string; route: string; swatch: string[] }[] = [
  { id: 'night', label: 'Night', route: '#3BE28B', swatch: ['#0B1611', '#03130B'] },
  { id: 'photo', label: 'Your photo', route: '#FFFFFF', swatch: ['#5B6B62', '#25302A'] },
  { id: 'sticker', label: 'Sticker', route: '#FFFFFF', swatch: ['#D9D9D4', '#BDBDB6'] },
  { id: 'paper', label: 'Paper', route: '#1F7A4D', swatch: ['#F4F0E6', '#E7E1D2'] },
  { id: 'map', label: 'Map', route: '#1F7A4D', swatch: ['#E8EFE6', '#CFDCCB'] },
  { id: 'forest', label: 'Forest', route: '#FFFFFF', swatch: ['#2C9A62', '#0D3A28'] },
  { id: 'sunset', label: 'Sunset', route: '#FFF4D6', swatch: ['#FF9A3D', '#C2304F'] },
];

export const ROUTE_COLORS = ['#FFFFFF', '#3BE28B', '#C8F26A', '#FFB020', '#5CC8F5', '#FF6B5B', '#10231A'];

export type StorySpec = {
  template: StoryTemplate;
  routeColor: string;
  title: string;
  kicker: string;
  km: string;
  stats: StoryStat[];
  route: GpsPoint[];
  photo?: string | null;
  bike: boolean;
  speeds?: number[] | null;
};

/**
 * One ride story, drawn at any width with a 9:16 shape. Everything is sized
 * from the width, so the small preview and the 1080 × 1920 export look the same.
 */
export function StoryCanvas({ spec, width }: { spec: StorySpec; width: number }) {
  const u = width / 100;
  const height = (width * 16) / 9;
  const t = spec.template;
  const light = t === 'paper' || t === 'map';
  const ink = light ? '#10231A' : '#FFFFFF';
  const soft = light ? 'rgba(16,35,26,0.55)' : 'rgba(255,255,255,0.72)';
  const shadow = t === 'sticker' || t === 'photo' ? { textShadowColor: 'rgba(0,0,0,0.45)', textShadowRadius: u * 1.2, textShadowOffset: { width: 0, height: u * 0.2 } } : null;

  const artTop = t === 'map' ? 0 : height * 0.17;
  const artH = t === 'map' ? height * 0.6 : height * 0.43;

  return (
    <View style={{ width, height, overflow: 'hidden', backgroundColor: t === 'sticker' ? 'transparent' : undefined }} collapsable={false}>
      <StoryBackground spec={spec} width={width} height={height} />

      {t === 'map' ? (
        <View style={{ position: 'absolute', left: 0, top: 0, width, height: artH }}>
          {spec.route.length > 1 ? <RouteMap route={spec.route} style={{ width, height: artH }} padding={u * 9} light /> : <View style={{ flex: 1, backgroundColor: '#DDE6DA' }} />}
          <Svg width={width} height={u * 14} style={{ position: 'absolute', left: 0, bottom: 0 }}>
            <Defs>
              <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor="#F4F0E6" stopOpacity="0" />
                <Stop offset="1" stopColor="#F4F0E6" stopOpacity="1" />
              </LinearGradient>
            </Defs>
            <Rect width={width} height={u * 14} fill="url(#fade)" />
          </Svg>
        </View>
      ) : (
        <RouteArt route={spec.route} color={spec.routeColor} x={u * 9} y={artTop} w={width - u * 18} h={artH} u={u} casing={t === 'sticker' || t === 'photo'} bike={spec.bike} glow={t === 'night' || t === 'forest' || t === 'sunset'} />
      )}

      {/* top: date line and title */}
      {t !== 'map' && (
        <View style={{ position: 'absolute', left: u * 8, right: u * 8, top: u * 10 }}>
          <Text style={[{ fontFamily: fonts.semibold, fontSize: u * 3.1, lineHeight: u * 4.2, letterSpacing: u * 0.35, color: soft }, shadow]}>{spec.kicker.toUpperCase()}</Text>
          {spec.title ? <Text numberOfLines={2} style={[{ fontFamily: fonts.bold, fontSize: u * 6.6, lineHeight: u * 7.8, letterSpacing: -u * 0.18, color: ink, marginTop: u * 1 }, shadow]}>{spec.title}</Text> : null}
        </View>
      )}

      {/* bottom: the big number, stats, badge */}
      <View style={{ position: 'absolute', left: u * 8, right: u * 8, bottom: u * 9 }}>
        {t === 'map' && (
          <>
            <Text style={{ fontFamily: fonts.semibold, fontSize: u * 3.1, lineHeight: u * 4.2, letterSpacing: u * 0.35, color: soft }}>{spec.kicker.toUpperCase()}</Text>
            {spec.title ? <Text numberOfLines={2} style={{ fontFamily: fonts.bold, fontSize: u * 5.6, lineHeight: u * 6.8, color: ink, marginTop: u * 0.6, marginBottom: u * 1.5 }}>{spec.title}</Text> : null}
          </>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: u * 1.6 }}>
          <Text style={[{ fontFamily: fonts.bold, fontSize: u * 24, lineHeight: u * 25, letterSpacing: -u * 1.1, color: ink, fontVariant: ['tabular-nums'] }, shadow]}>{spec.km}</Text>
          <Text style={[{ fontFamily: fonts.semibold, fontSize: u * 6, lineHeight: u * 9, color: soft, marginBottom: u * 1.6 }, shadow]}>km</Text>
        </View>
        {spec.speeds && spec.speeds.length > 3 && <SpeedRibbon speeds={spec.speeds} w={width - u * 16} h={u * 9} color={spec.template === 'map' || spec.template === 'paper' ? '#1F7A4D' : spec.routeColor} />}
        {spec.stats.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: u * 3, rowGap: u * 3.4 }}>
            {spec.stats.map((s) => (
              <View key={s.key} style={{ width: spec.stats.length === 3 ? '33.3%' : '50%', paddingRight: u * 2 }}>
                <Text style={[{ fontFamily: fonts.semibold, fontSize: u * 2.7, letterSpacing: u * 0.3, color: soft }, shadow]}>{s.label.toUpperCase()}</Text>
                <Text numberOfLines={1} style={[{ fontFamily: fonts.bold, fontSize: u * 6.2, lineHeight: u * 7.6, color: ink, fontVariant: ['tabular-nums'] }, shadow]}>
                  {s.value}{s.unit ? <Text style={{ fontFamily: fonts.semibold, fontSize: u * 3.4, color: soft }}>{` ${s.unit}`}</Text> : null}
                </Text>
              </View>
            ))}
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: u * 2, marginTop: u * 5.4 }}>
          <StorySignature u={u} light={light} shadow={shadow} />
        </View>
      </View>
    </View>
  );
}

/** The app's mark: logo and name, small and quiet, so nobody wants to crop it. */
export function StorySignature({ u, light, shadow, style }: { u: number; light: boolean; shadow?: object | null; style?: object }) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: u * 1.5 }, style]}>
      <View style={{ width: u * 5.4, height: u * 5.4, borderRadius: u * 1.5, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
        backgroundColor: light ? '#1F7A4D' : 'rgba(255,255,255,0.12)', borderWidth: light ? 0 : Math.max(1, u * 0.16), borderColor: 'rgba(255,255,255,0.26)' }}>
        <Logo size={u * 5.4} glyph={0.82} upper="#FFFFFF" lower={light ? '#BFEBD2' : 'rgba(255,255,255,0.5)'} line={light ? '#1A6E45' : 'rgba(0,0,0,0.35)'} />
      </View>
      <Text style={[{ fontFamily: fonts.semibold, fontSize: u * 3.4, letterSpacing: u * 0.02, color: light ? 'rgba(16,35,26,0.7)' : 'rgba(255,255,255,0.85)' }, shadow]}>SplitRide</Text>
    </View>
  );
}

export function StoryBackground({ spec, width, height }: { spec: Pick<StorySpec, 'template' | 'photo'>; width: number; height: number }) {
  const t = spec.template;
  if (t === 'sticker') return null;
  if (t === 'photo' && spec.photo) {
    return (
      <>
        <Image source={{ uri: spec.photo }} style={{ position: 'absolute', width, height }} resizeMode="cover" />
        <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
          <Defs>
            <LinearGradient id="scrim" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor="#000" stopOpacity="0.5" />
              <Stop offset="0.28" stopColor="#000" stopOpacity="0.05" />
              <Stop offset="0.52" stopColor="#000" stopOpacity="0.08" />
              <Stop offset="1" stopColor="#000" stopOpacity="0.78" />
            </LinearGradient>
          </Defs>
          <Rect width={width} height={height} fill="url(#scrim)" />
        </Svg>
      </>
    );
  }
  const tpl = STORY_TEMPLATES.find((x) => x.id === t)!;
  const [a, b] = t === 'photo' ? ['#3A4740', '#141A17'] : tpl.swatch;
  return (
    <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
      <Defs>
        <LinearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1">
          <Stop offset="0" stopColor={a} />
          <Stop offset="1" stopColor={b} />
        </LinearGradient>
        <RadialGradient id="glow" cx="0.5" cy="0.38" r="0.55">
          <Stop offset="0" stopColor={t === 'night' ? '#1E7A4C' : '#FFFFFF'} stopOpacity={t === 'night' ? 0.55 : t === 'paper' ? 0 : 0.16} />
          <Stop offset="1" stopColor="#000" stopOpacity="0" />
        </RadialGradient>
        <Pattern id="dots" width={width / 22} height={width / 22} patternUnits="userSpaceOnUse">
          <Circle cx={1.2} cy={1.2} r={width / 900} fill={t === 'paper' ? '#10231A' : '#FFFFFF'} fillOpacity={t === 'paper' ? 0.12 : 0.07} />
        </Pattern>
      </Defs>
      <Rect width={width} height={height} fill="url(#bg)" />
      <Rect width={width} height={height} fill="url(#glow)" />
      {(t === 'night' || t === 'paper' || t === 'map') && <Rect width={width} height={height} fill="url(#dots)" />}
    </Svg>
  );
}

/** The route drawn as art: smoothed, kept in shape, with a glow on dark backgrounds. */
function RouteArt({ route, color, x, y, w, h, u, casing, bike, glow }: {
  route: GpsPoint[]; color: string; x: number; y: number; w: number; h: number; u: number; casing: boolean; bike: boolean; glow: boolean;
}) {
  if (route.length < 2) return null;
  const step = Math.max(1, Math.ceil(route.length / 500));
  const pts = route.filter((_, i) => i % step === 0 || i === route.length - 1);
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const xs = pts.map((p) => p.lng * k), ys = pts.map((p) => -p.lat);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const sw = maxX - minX || 1e-6, sh = maxY - minY || 1e-6;
  const pad = u * 4;
  const scale = Math.min((w - pad * 2) / sw, (h - pad * 2) / sh);
  const ox = x + (w - sw * scale) / 2, oy = y + (h - sh * scale) / 2;
  const P = pts.map((_, i) => ({ x: ox + (xs[i] - minX) * scale, y: oy + (ys[i] - minY) * scale }));
  let d = `M${P[0].x.toFixed(1)},${P[0].y.toFixed(1)}`;
  for (let i = 1; i < P.length - 1; i++) {
    const mx = (P[i].x + P[i + 1].x) / 2, my = (P[i].y + P[i + 1].y) / 2;
    d += ` Q${P[i].x.toFixed(1)},${P[i].y.toFixed(1)} ${mx.toFixed(1)},${my.toFixed(1)}`;
  }
  d += ` L${P[P.length - 1].x.toFixed(1)},${P[P.length - 1].y.toFixed(1)}`;
  const a = P[0], b = P[P.length - 1];
  const prev = P[Math.max(0, P.length - 6)];
  // The rider's bike parked on the finish, facing the way the ride ended.
  const bw = u * 13, bh = bw * (126 / 192);
  return (
    <>
      <Svg width={x * 2 + w} height={y + h + u * 4} style={StyleSheet.absoluteFill}>
        {glow && <Path d={d} stroke={color} strokeOpacity={0.14} strokeWidth={u * 4.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {glow && <Path d={d} stroke={color} strokeOpacity={0.28} strokeWidth={u * 2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {casing && <Path d={d} stroke="#000000" strokeOpacity={0.35} strokeWidth={u * 2.4} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        <Path d={d} stroke={color} strokeWidth={u * 1.15} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <Circle cx={a.x} cy={a.y} r={u * 1.5} fill={casing ? '#000000' : 'transparent'} fillOpacity={0.3} stroke={color} strokeWidth={u * 0.7} />
        {!bike && <Circle cx={b.x} cy={b.y} r={u * 1.9} fill={color} />}
      </Svg>
      {bike && (
        <Image source={BIKE as ImageSourcePropType} resizeMode="contain"
          style={{ position: 'absolute', left: b.x - bw / 2, top: b.y - bh * 0.92, width: bw, height: bh, transform: [{ scaleX: b.x < prev.x ? -1 : 1 }] }} />
      )}
    </>
  );
}

/** Speed through the ride as a soft ribbon (like a heart-rate strip). */
function SpeedRibbon({ speeds, w, h, color }: { speeds: number[]; w: number; h: number; color: string }) {
  const max = Math.max(20, ...speeds);
  const n = speeds.length;
  const ys = speeds.map((v) => h - 2 - (v / max) * (h - 6));
  let d = `M0,${h} L0,${ys[0].toFixed(1)}`;
  for (let i = 1; i < n; i++) {
    const x0 = ((i - 1) / (n - 1)) * w, x1 = (i / (n - 1)) * w, mx = (x0 + x1) / 2;
    d += ` C${mx.toFixed(1)},${ys[i - 1].toFixed(1)} ${mx.toFixed(1)},${ys[i].toFixed(1)} ${x1.toFixed(1)},${ys[i].toFixed(1)}`;
  }
  d += ` L${w},${h} Z`;
  return (
    <Svg width={w} height={h} style={{ marginTop: h * 0.25 }}>
      <Defs>
        <LinearGradient id="rib" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={color} stopOpacity="0.75" />
          <Stop offset="1" stopColor={color} stopOpacity="0.08" />
        </LinearGradient>
      </Defs>
      <Path d={d} fill="url(#rib)" />
    </Svg>
  );
}
