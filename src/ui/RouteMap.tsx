import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { Animated as RNAnimated, Easing, Image, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing as REasing, useAnimatedProps, useAnimatedReaction, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, Path, Pattern, Polyline, Rect } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';
import { haversineM, type GpsPoint } from '@/domain/geo';
import { formatClock, formatDuration } from '@/domain/format';
import { space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

const TILE = 256;
const MIN_Z = 3;
const MAX_Z = 17;
const OSM_MAX_Z = 19;
const MAX_SCALE = 4;
const SPRING = { damping: 22, stiffness: 220, mass: 0.8 } as const;

const AnimatedPolyline = Animated.createAnimatedComponent(Polyline);
// The replay bike: a drawn PNG (assets/ride-bike.png, 192×126), its wheels sit on the route.
const BIKE_W = 46, BIKE_H = 30, WHEEL_LINE = 0.42;
const BIKE = require('../../assets/ride-bike.png');
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/**
 * A ride's route on a real street map.
 *
 * Street tiles come from OpenStreetMap's free tile server (no API key; its
 * usage policy asks apps to identify themselves, hence the User-Agent). They
 * are plain images, so no map SDK is needed. In dark mode the tiles are
 * dimmed so the map doesn't glare.
 * If the phone is offline the tiles simply don't load and the route still
 * shows on the dotted canvas underneath.
 *
 * With `interactive`: a timeline under the map replays the ride. Slide a
 * finger along it and the dot glides along the route, showing how far in,
 * what time and how fast at each moment; or press play. Tapping the route
 * jumps there. Pinch to zoom and move with two fingers; double tap, or the
 * button in the corner, to see the whole route again.
 */
export function RouteMap({ route, live, style, padding = 48, tiles = true, interactive = false, light = false }: {
  route: GpsPoint[]; live?: boolean; style?: ViewStyle; padding?: number; tiles?: boolean; interactive?: boolean;
  /** Always draw the light map (for images shared outside the app). */
  light?: boolean;
}) {
  const theme = useTheme();
  const colors = theme.colors;
  const dark = theme.dark && !light;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [pulse] = useState(() => new RNAnimated.Value(0));

  useEffect(() => {
    if (!live) return;
    const loop = RNAnimated.loop(RNAnimated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [live, pulse]);

  const view = useMemo(() => fit(route, size.w, size.h, padding), [route, size, padding]);
  // Interactive maps load one zoom level deeper, so they stay sharp when zoomed in.
  const tileSet = useMemo(() => (view ? cover(view, size.w, size.h, interactive ? Math.min(OSM_MAX_Z, view.z + 1) : view.z) : null), [view, size, interactive]);
  const pts = useMemo(() => view?.pts ?? [], [view]);
  const first = pts[0];
  const last = pts[pts.length - 1];
  const line = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  // ---- zoom and pan (two fingers), as a transform on the map layer
  const s = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const s0 = useSharedValue(1);
  const tx0 = useSharedValue(0);
  const ty0 = useSharedValue(0);
  const fx0 = useSharedValue(0);
  const fy0 = useSharedValue(0);
  const W = useSharedValue(0);
  const H = useSharedValue(0);
  useEffect(() => { W.set(size.w); H.set(size.h); }, [size, W, H]);
  const [zoomed, setZoomed] = useState(false);

  // ---- the moment shown: a share of the ride's time, 0..1 (-1 = none).
  // Everything the dot needs lives on the UI thread, so it follows the finger
  // every frame without waiting on JavaScript.
  const marks = useMemo(() => along(route), [route]);
  const [picked, setPicked] = useState<number | null>(null);
  const prog = useSharedValue(-1);
  const xs = useSharedValue<number[]>([]);
  const ys = useSharedValue<number[]>([]);
  const fr = useSharedValue<number[]>([]);
  useEffect(() => {
    const t0 = route[0]?.t ?? 0, span = Math.max(1, (route[route.length - 1]?.t ?? 0) - t0);
    xs.set(pts.map((p) => p.x));
    ys.set(pts.map((p) => p.y));
    fr.set(route.map((p) => (p.t - t0) / span));
  }, [pts, route, xs, ys, fr]);

  // Which point the moment falls in; the screen text updates only when it changes.
  useAnimatedReaction(
    () => (prog.get() < 0 ? -1 : segmentAt(fr.get(), prog.get())),
    (i, prev) => { if (i !== prev) scheduleOnRN(setPicked, i < 0 ? null : i); },
  );

  const pick = (x: number, y: number, snapAny: boolean) => {
    if (!pts.length) return;
    // Container → map layer, undoing the zoom.
    const cx = size.w / 2, cy = size.h / 2;
    const k = s.get();
    const px = cx + (x - cx - tx.get()) / k;
    const py = cy + (y - cy - ty.get()) / k;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = (pts[i].x - px) ** 2 + (pts[i].y - py) ** 2;
      if (d < bestD) { bestD = d; best = i; }
    }
    const near = Math.sqrt(bestD) * k < 44;
    if (!snapAny && !near) { cancelAnimation(prog); prog.set(-1); return; }
    const to = fr.get()[best] ?? 0;
    cancelAnimation(prog);
    // A tap glides there; a held drag follows the finger directly.
    prog.set(snapAny && prog.get() >= 0 ? to : withTiming(to, { duration: 260, easing: REasing.out(REasing.cubic) }));
  };
  const markZoomed = (z: boolean) => setZoomed(z);

  const pinch = usePinchGesture({
    enabled: interactive,
    onActivate: (e) => {
      'worklet';
      s0.set(s.get()); tx0.set(tx.get()); ty0.set(ty.get());
      fx0.set(e.focalX); fy0.set(e.focalY);
    },
    onUpdate: (e) => {
      'worklet';
      const next = Math.max(1, Math.min(MAX_SCALE, s0.get() * e.scale));
      const k = next / s0.get();
      const cx = W.get() / 2, cy = H.get() / 2;
      // Zoom around the fingers, and follow them as they move.
      let x = (fx0.get() - cx) * (1 - k) + k * tx0.get() + (e.focalX - fx0.get());
      let y = (fy0.get() - cy) * (1 - k) + k * ty0.get() + (e.focalY - fy0.get());
      const mx = (W.get() * (next - 1)) / 2, my = (H.get() * (next - 1)) / 2;
      x = Math.max(-mx, Math.min(mx, x));
      y = Math.max(-my, Math.min(my, y));
      s.set(next); tx.set(x); ty.set(y);
    },
    onDeactivate: () => {
      'worklet';
      if (s.get() < 1.08) {
        s.set(withSpring(1, SPRING)); tx.set(withSpring(0, SPRING)); ty.set(withSpring(0, SPRING));
        scheduleOnRN(markZoomed, false);
      } else {
        scheduleOnRN(markZoomed, true);
      }
    },
  });

  const reset = () => {
    s.set(withSpring(1, SPRING)); tx.set(withSpring(0, SPRING)); ty.set(withSpring(0, SPRING));
    setZoomed(false);
  };
  const resetFromUI = () => { 'worklet'; s.set(withSpring(1, SPRING)); tx.set(withSpring(0, SPRING)); ty.set(withSpring(0, SPRING)); scheduleOnRN(markZoomed, false); };

  const doubleTap = useTapGesture({ enabled: interactive, numberOfTaps: 2, onActivate: () => { 'worklet'; resetFromUI(); } });
  const tap = useTapGesture({ enabled: interactive, onActivate: (e) => { 'worklet'; scheduleOnRN(pick, e.x, e.y, false); } });
  // Touch and hold, then slide along the route. A quick swipe still scrolls the page.
  const scrub = usePanGesture({
    enabled: interactive,
    maxPointers: 1,
    activateAfterLongPress: 160,
    onActivate: (e) => { 'worklet'; scheduleOnRN(pick, e.x, e.y, true); },
    onUpdate: (e) => { 'worklet'; scheduleOnRN(pick, e.x, e.y, true); },
  });
  const gesture = useSimultaneousGestures(pinch, scrub, useExclusiveGestures(doubleTap, tap));

  const layer = useAnimatedStyle(() => ({ transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: s.get() }] }));
  // Lines and dots keep their size on screen while the map zooms.
  const casing = useAnimatedProps(() => ({ strokeWidth: 9 / s.get() }));
  const stroke = useAnimatedProps(() => ({ strokeWidth: 4.5 / s.get() }));
  const startDot = useAnimatedProps(() => ({ r: 6.5 / s.get(), strokeWidth: 3 / s.get() }));
  const endDot = useAnimatedProps(() => ({ r: 8 / s.get(), strokeWidth: 3 / s.get() }));
  // The replay marker: a little bike riding the route, facing the way it goes.
  const rider = useAnimatedStyle(() => {
    const p = prog.get(), f = fr.get(), X = xs.get(), Y = ys.get();
    if (p < 0 || X.length === 0) return { opacity: 0, transform: [{ translateX: -100 }, { translateY: -100 }] };
    // Between two fixes, slide smoothly instead of hopping point to point.
    const i = segmentAt(f, p), j = Math.min(i + 1, X.length - 1);
    const span = f[j] - f[i];
    const u = span > 0 ? Math.min(1, Math.max(0, (p - f[i]) / span)) : 0;
    const x = X[i] + (X[j] - X[i]) * u, y = Y[i] + (Y[j] - Y[i]) * u;
    // Lean with the road: the heading here, eased toward the next fix's heading.
    const h0 = headingAt(X, Y, i), h1 = headingAt(X, Y, j);
    let d = h1 - h0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const h = h0 + d * u;
    // A side-view bike would ride upside down going left, so it flips and tilts the other way.
    const flip = Math.cos(h) < 0;
    const tilt = flip ? h - Math.PI * (h > 0 ? 1 : -1) : h;
    const k = 1 / s.get();
    // A small bounce, as if riding over the road. The wheels sit on the route, so lift by the wheel offset.
    const bob = Math.sin(p * 900) * 0.6;
    return {
      opacity: 1,
      transform: [
        { translateX: x - BIKE_W / 2 }, { translateY: y - BIKE_H / 2 },
        { rotate: `${tilt}rad` }, { scale: k }, { scaleX: flip ? -1 : 1 },
        { translateY: -WHEEL_LINE * BIKE_H + bob },
      ],
    };
  });
  const halo = useAnimatedProps(() => {
    const p = prog.get(), f = fr.get(), X = xs.get(), Y = ys.get();
    if (p < 0 || X.length === 0) return { cx: -100, cy: -100, r: 0 };
    const i = segmentAt(f, p), j = Math.min(i + 1, X.length - 1);
    const span = f[j] - f[i];
    const u = span > 0 ? Math.min(1, Math.max(0, (p - f[i]) / span)) : 0;
    return { cx: X[i] + (X[j] - X[i]) * u, cy: Y[i] + (Y[j] - Y[i]) * u, r: 20 / s.get() };
  });

  const info = picked != null ? marks[picked] : null;

  const content = (
    <Animated.View style={[StyleSheet.absoluteFill, interactive && layer]}>
      {size.w > 0 && (
        <Svg width={size.w} height={size.h} style={StyleSheet.absoluteFill}>
          <Defs>
            <Pattern id="grid" width={28} height={28} patternUnits="userSpaceOnUse">
              <Circle cx={1} cy={1} r={1} fill={colors.mapGrid} />
            </Pattern>
          </Defs>
          <Rect width={size.w} height={size.h} fill="url(#grid)" />
        </Svg>
      )}

      {tiles && tileSet && tileSet.map((t) => (
        <Image
          key={`${t.z}/${t.x}/${t.y}`}
          source={{ uri: tileUrl(t.z, t.x, t.y), headers: TILE_HEADERS }}
          style={{ position: 'absolute', left: t.left, top: t.top, width: t.size, height: t.size }}
          fadeDuration={150}
          accessibilityIgnoresInvertColors
        />
      ))}
      {tiles && view && dark && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(12,14,13,0.5)' }]} />}

      {size.w > 0 && (
        <Svg width={size.w} height={size.h} style={StyleSheet.absoluteFill}>
          {pts.length > 1 && (interactive ? (
            <>
              <AnimatedPolyline animatedProps={casing} points={line} fill="none" stroke={dark ? '#0B0C0B' : '#FFFFFF'} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.9} />
              <AnimatedPolyline animatedProps={stroke} points={line} fill="none" stroke={colors.mapRoute} strokeLinecap="round" strokeLinejoin="round" />
            </>
          ) : (
            <>
              <Polyline points={line} fill="none" stroke={dark ? '#0B0C0B' : '#FFFFFF'} strokeWidth={9} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={0.9} />
              <Polyline points={line} fill="none" stroke={colors.mapRoute} strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
            </>
          ))}
          {first && (interactive
            ? <AnimatedCircle animatedProps={startDot} cx={first.x} cy={first.y} fill="#FFFFFF" stroke={colors.mapRoute} />
            : <Circle cx={first.x} cy={first.y} r={6.5} fill="#FFFFFF" stroke={colors.mapRoute} strokeWidth={3} />)}
          {last && pts.length > 1 && (interactive
            ? <AnimatedCircle animatedProps={endDot} cx={last.x} cy={last.y} fill={colors.text} stroke="#FFFFFF" />
            : <Circle cx={last.x} cy={last.y} r={8} fill={live ? colors.brand : colors.text} stroke="#FFFFFF" strokeWidth={3} />)}
          {interactive && <AnimatedCircle animatedProps={halo} fill={colors.brand} fillOpacity={0.18} />}
        </Svg>
      )}
      {interactive && size.w > 0 && (
        <Animated.Image pointerEvents="none" source={BIKE} resizeMode="contain" style={[styles.rider, rider]} accessibilityIgnoresInvertColors />
      )}
    </Animated.View>
  );

  const mapBox = (
    <View style={[{ backgroundColor: colors.mapBackground, overflow: 'hidden' }, style]} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      {interactive ? (
        // The gesture sits on a layer that never moves, so touch points are
        // in plain map-box coordinates. (It used to sit on the zoomed layer,
        // which counted the zoom twice and put the dot away from the finger.)
        <GestureDetector gesture={gesture}>
          <View style={StyleSheet.absoluteFill} collapsable={false}>{content}</View>
        </GestureDetector>
      ) : content}

      {live && last && pts.length > 1 && (
        <RNAnimated.View
          pointerEvents="none"
          style={{
            position: 'absolute', left: last.x - 8, top: last.y - 8, width: 16, height: 16, borderRadius: 8, backgroundColor: colors.brand,
            opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] }),
            transform: [{ scale: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 3.2] }) }],
          }}
        />
      )}

      {interactive && pts.length > 1 && (
        <View pointerEvents="none" style={[styles.info, { backgroundColor: dark ? 'rgba(20,22,21,0.88)' : 'rgba(255,255,255,0.94)' }]}>
          {info ? (
            <Text variant="footnote" numeric>
              <Text variant="footnote" numeric style={{ fontFamily: 'Inter_600SemiBold' }}>{info.km.toFixed(1)} km</Text>
              {'  ·  '}{formatClock(info.t)}{info.kmh != null ? `  ·  ${Math.round(info.kmh)} km/h` : ''}
            </Text>
          ) : (
            <Text variant="caption" tone="secondary">Slide below to replay · pinch to zoom</Text>
          )}
        </View>
      )}

      {interactive && zoomed && (
        <Pressable onPress={reset} hitSlop={8} accessibilityRole="button" accessibilityLabel="Show the whole route" style={[styles.reset, { backgroundColor: dark ? 'rgba(20,22,21,0.88)' : 'rgba(255,255,255,0.94)' }]}>
          <Icon name="scan-outline" size={18} color={colors.text} />
        </Pressable>
      )}

      {tiles && view && (
        <View pointerEvents="none" style={[styles.credit, { backgroundColor: dark ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.7)' }]}>
          <Text variant="caption" tone="secondary" style={{ fontSize: 9, lineHeight: 12 }}>© OpenStreetMap contributors</Text>
        </View>
      )}
    </View>
  );

  if (!interactive || pts.length < 2) return mapBox;
  return (
    <View style={{ gap: space.sm }}>
      {mapBox}
      <Scrubber route={route} marks={marks} prog={prog} />
    </View>
  );
}

/** Index of the fix at or just before share p of the ride's time (binary search; runs on the UI thread). */
/** Direction of the route at fix i, over about 14 px either way so GPS wobble doesn't twitch it. */
function headingAt(X: number[], Y: number[], i: number) {
  'worklet';
  const n = X.length;
  if (n < 2) return 0;
  let a = i, b = i;
  while (a > 0 && i - a < 12 && Math.hypot(X[i] - X[a], Y[i] - Y[a]) < 14) a--;
  while (b < n - 1 && b - i < 12 && Math.hypot(X[b] - X[i], Y[b] - Y[i]) < 14) b++;
  if (a === b) return 0;
  return Math.atan2(Y[b] - Y[a], X[b] - X[a]);
}

function segmentAt(f: number[], p: number) {
  'worklet';
  let lo = 0, hi = f.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (f[mid] <= p) lo = mid; else hi = mid - 1;
  }
  return lo;
}

const BARS = 64;

/**
 * The ride as a timeline: the shape is the speed over time. Slide along it to
 * move the dot on the map, or press play to watch the ride replay.
 */
function Scrubber({ route, marks, prog }: { route: GpsPoint[]; marks: ReturnType<typeof along>; prog: SharedNum }) {
  const { colors } = useTheme();
  const [w, setW] = useState(0);
  const [playing, setPlaying] = useState(false);
  const width = useSharedValue(0);
  useEffect(() => { width.set(w); }, [w, width]);

  const t0 = route[0].t, span = Math.max(1, route[route.length - 1].t - t0);
  // Speed profile: the fastest moment in each slice of time.
  const shape = useMemo(() => {
    const top = new Array<number>(BARS).fill(0);
    marks.forEach((m) => {
      const b = Math.min(BARS - 1, Math.floor(((m.t - t0) / span) * BARS));
      top[b] = Math.max(top[b], m.kmh ?? 0);
    });
    const max = Math.max(20, ...top);
    return top.map((v) => v / max);
  }, [marks, t0, span]);

  const H = 44;
  const area = useMemo(() => {
    if (!w) return '';
    const step = w / (BARS - 1);
    const ys = shape.map((v) => H - 4 - v * (H - 10));
    let d = `M0,${H} L0,${ys[0].toFixed(1)}`;
    for (let i = 1; i < BARS; i++) {
      const x0 = (i - 1) * step, x1 = i * step, mx = (x0 + x1) / 2;
      d += ` C${mx.toFixed(1)},${ys[i - 1].toFixed(1)} ${mx.toFixed(1)},${ys[i].toFixed(1)} ${x1.toFixed(1)},${ys[i].toFixed(1)}`;
    }
    return `${d} L${w},${H} Z`;
  }, [shape, w]);

  const tick = () => { if (Platform.OS !== 'web') Haptics.selectionAsync().catch(() => undefined); };
  const stopPlay = () => setPlaying(false);
  const setAt = (x: number) => {
    'worklet';
    const W = width.get();
    if (W <= 0) return;
    cancelAnimation(prog);
    prog.set(Math.min(1, Math.max(0, x / W)));
  };

  const pan = usePanGesture({
    activeOffsetX: [-3, 3],
    failOffsetY: [-14, 14],
    onBegin: (e) => { 'worklet'; setAt(e.x); scheduleOnRN(stopPlay); scheduleOnRN(tick); },
    onUpdate: (e) => { 'worklet'; setAt(e.x); },
  });
  const tapAt = useTapGesture({ onActivate: (e) => { 'worklet'; setAt(e.x); scheduleOnRN(stopPlay); } });
  const gesture = useSimultaneousGestures(pan, tapAt);

  const play = () => {
    if (playing) { cancelAnimation(prog); setPlaying(false); return; }
    const from = prog.get() < 0 || prog.get() >= 0.999 ? 0 : prog.get();
    prog.set(from);
    setPlaying(true);
    // About 8 seconds for a whole ride, whatever its length.
    prog.set(withTiming(1, { duration: 8000 * (1 - from), easing: REasing.linear }, (done) => { if (done) scheduleOnRN(stopPlay); }));
    tick();
  };

  const fill = useAnimatedStyle(() => ({ width: Math.max(0, prog.get()) * width.get() }));
  const head = useAnimatedStyle(() => ({ opacity: prog.get() < 0 ? 0 : 1, transform: [{ translateX: Math.max(0, prog.get()) * width.get() - 1 }] }));

  return (
    <View style={styles.scrubRow}>
      <Pressable onPress={play} hitSlop={8} accessibilityRole="button" accessibilityLabel={playing ? 'Pause replay' : 'Replay the ride'} style={[styles.play, { backgroundColor: colors.brand }]}>
        <Icon name={playing ? 'pause' : 'play'} size={18} color="#FFFFFF" />
      </Pressable>
      <GestureDetector gesture={gesture}>
        <View style={[styles.track, { backgroundColor: colors.fill, height: H }]} onLayout={(e) => setW(e.nativeEvent.layout.width)} collapsable={false}
          accessibilityRole="adjustable" accessibilityLabel={`Ride timeline, ${formatDuration(span)}`}>
          {w > 0 && (
            <>
              <Svg width={w} height={H} style={StyleSheet.absoluteFill}>
                <Path d={area} fill={colors.textTertiary} fillOpacity={0.35} />
              </Svg>
              <Animated.View style={[styles.fillClip, fill]} pointerEvents="none">
                <Svg width={w} height={H}>
                  <Path d={area} fill={colors.brand} fillOpacity={0.9} />
                </Svg>
              </Animated.View>
              <Animated.View pointerEvents="none" style={[styles.head, { backgroundColor: colors.text }, head]} />
            </>
          )}
        </View>
      </GestureDetector>
    </View>
  );
}

/** For each point: km from the start, time, and speed over the ~10 seconds around it. */
function along(route: GpsPoint[]) {
  let m = 0;
  const out: { km: number; t: number; kmh: number | null }[] = [];
  for (let i = 0; i < route.length; i++) {
    if (i > 0) {
      const d = haversineM(route[i - 1], route[i]);
      const dt = route[i].t - route[i - 1].t;
      if (dt > 0 && (d / dt) * 3600 <= 160) m += d;
    }
    out.push({ km: m / 1000, t: route[i].t, kmh: null });
  }
  for (let i = 0; i < route.length; i++) {
    let a = i, b = i;
    while (a > 0 && route[i].t - route[a - 1].t <= 5000) a--;
    while (b < route.length - 1 && route[b + 1].t - route[i].t <= 5000) b++;
    const dt = route[b].t - route[a].t;
    out[i].kmh = dt >= 2000 ? ((out[b].km - out[a].km) / dt) * 3_600_000 : null;
  }
  return out;
}

const tileUrl = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
const TILE_HEADERS = { 'User-Agent': 'SplitRide/1.8 (Android; bike ride and fuel tracker)' };

// Web Mercator, in pixels at zoom z.
const px = (lng: number, z: number) => ((lng + 180) / 360) * TILE * 2 ** z;
const py = (lat: number, z: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z;
};

/** Largest zoom that fits the whole route, the route centred. */
export function fit(route: Pick<GpsPoint, 'lat' | 'lng'>[], w: number, h: number, pad: number) {
  if (!route.length || !w || !h) return null;
  const lats = route.map((p) => p.lat);
  const lngs = route.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  let z = MAX_Z - 1;
  for (; z > MIN_Z; z--) {
    if (px(maxLng, z) - px(minLng, z) <= w - pad * 2 && py(minLat, z) - py(maxLat, z) <= h - pad * 2) break;
  }
  const cx = (px(minLng, z) + px(maxLng, z)) / 2;
  const cy = (py(minLat, z) + py(maxLat, z)) / 2;
  const ox = cx - w / 2;
  const oy = cy - h / 2;
  const pts = route.map((p) => ({ x: px(p.lng, z) - ox, y: py(p.lat, z) - oy }));
  return { z, ox, oy, pts, tiles: cover({ z, ox, oy }, w, h, z) };
}

/** The tiles at zoom `zt` that cover a view laid out at zoom `z`, placed and sized in view pixels. */
function cover(v: { z: number; ox: number; oy: number }, w: number, h: number, zt: number) {
  const f = 2 ** (zt - v.z);
  const size = TILE / f;
  const ox = v.ox * f, oy = v.oy * f;
  const n = 2 ** zt;
  const out: { z: number; x: number; y: number; left: number; top: number; size: number }[] = [];
  for (let tx = Math.floor(ox / TILE); tx <= Math.floor((ox + w * f) / TILE); tx++) {
    for (let ty = Math.floor(oy / TILE); ty <= Math.floor((oy + h * f) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      out.push({ z: zt, x: ((tx % n) + n) % n, y: ty, left: (tx * TILE - ox) / f, top: (ty * TILE - oy) / f, size });
    }
  }
  return out;
}

type SharedNum = ReturnType<typeof useSharedValue<number>>;

const styles = StyleSheet.create({
  rider: { position: 'absolute', left: 0, top: 0, width: BIKE_W, height: BIKE_H },
  scrubRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  play: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  track: { flex: 1, borderRadius: 12, overflow: 'hidden' },
  fillClip: { position: 'absolute', left: 0, top: 0, bottom: 0, overflow: 'hidden' },
  head: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 2, borderRadius: 1 },
  credit: { position: 'absolute', right: 6, bottom: 6, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
  info: { position: 'absolute', left: 10, top: 10, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, maxWidth: '80%' },
  reset: { position: 'absolute', right: 10, top: 10, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
});
