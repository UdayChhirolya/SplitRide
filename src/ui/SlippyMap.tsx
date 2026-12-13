import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withDecay, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';
import { useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

const TILE = 256;
const MIN_Z = 3;
const MAX_Z = 18;
const OSM_MAX = 19;
const MARGIN = 0.5; // extra drawn around the screen, as a share of its size
const HEADERS = { 'User-Agent': 'SplitRide/1.14 (Android; bike ride and fuel tracker)' };

export type MapLine = { id: string; pts: [number, number][]; style: 'old' | 'new' };

// Web Mercator, 0..1
const mx = (lng: number) => (lng + 180) / 360;
const my = (lat: number) => {
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};

type View0 = { Z: number; cx: number; cy: number };

/**
 * A street map you can really move around: one finger to pan (with a fling),
 * two to pinch-zoom around your fingers, double tap to zoom in. While a finger
 * moves, the map layer is only transformed on the UI thread (no JavaScript per
 * frame); when it stops, the tiles for the new zoom are loaded so it stays
 * sharp. A blurrier layer from 2 zoom levels up sits underneath, so there is
 * never a blank square while new tiles arrive.
 */
export function SlippyMap({ lines, style, onLinePress, colors: lineColors }: {
  lines: MapLine[]; style?: ViewStyle; onLinePress?: (ids: string[]) => void; colors: { old: string; new: string };
}) {
  const { colors, dark } = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const world = useMemo(() => lines.map((l) => ({ id: l.id, style: l.style, p: l.pts.map(([la, ln]) => [mx(ln), my(la)] as [number, number]) })), [lines]);

  // where the map looks (shared, UI thread) and what is drawn (React state)
  const cx = useSharedValue(0.5);
  const cy = useSharedValue(0.5);
  const z = useSharedValue(12);
  const [v, setV] = useState<View0>({ Z: 12, cx: 0.5, cy: 0.5 });
  const fitted = useRef(false);

  // ---- commit: re-centre the drawn layer on where the map now is
  const lastCommit = useRef(0);
  const commitNow = () => {
    lastCommit.current = Date.now();
    setV({ Z: Math.max(MIN_Z, Math.min(MAX_Z, Math.round(z.get()))), cx: cx.get(), cy: cy.get() });
  };
  const commitSoon = () => { if (Date.now() - lastCommit.current > 120) commitNow(); };

  const fitAll = (animate: boolean) => {
    if (!size.w || !world.length) return;
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
    for (const l of world) for (const [x, y] of l.p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const span = Math.max((x1 - x0) / (size.w - 60), (y1 - y0) / (size.h - 120), 1e-9);
    const zf = Math.max(MIN_Z, Math.min(16, Math.log2(1 / (span * TILE))));
    const tx = (x0 + x1) / 2, ty = (y0 + y1) / 2;
    if (animate) {
      const cfg = { duration: 450, easing: Easing.out(Easing.cubic) };
      cx.set(withTiming(tx, cfg)); cy.set(withTiming(ty, cfg));
      z.set(withTiming(zf, cfg, (done) => { if (done) scheduleOnRN(commitNow); }));
    } else {
      cx.set(tx); cy.set(ty); z.set(zf);
      setV({ Z: Math.round(zf), cx: tx, cy: ty });
    }
  };

  useEffect(() => {
    if (fitted.current || !size.w || !world.length) return;
    fitted.current = true;
    fitAll(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fit once, when the map first has a size and lines
  }, [size, world]);

  const W = useSharedValue(0), H = useSharedValue(0);
  useEffect(() => { W.set(size.w); H.set(size.h); }, [size, W, H]);
  const ZV = useSharedValue(v.Z), CX = useSharedValue(v.cx), CY = useSharedValue(v.cy);
  useEffect(() => { ZV.set(v.Z); CX.set(v.cx); CY.set(v.cy); }, [v, ZV, CX, CY]);

  const drift = () => {
    'worklet';
    const S = TILE * Math.pow(2, ZV.get());
    const k = Math.pow(2, z.get() - ZV.get());
    const dx = Math.abs(cx.get() - CX.get()) * S * k, dy = Math.abs(cy.get() - CY.get()) * S * k;
    return k < 0.72 || k > 1.42 || dx > W.get() * MARGIN * 0.6 || dy > H.get() * MARGIN * 0.6;
  };

  // ---- gestures
  const c0x = useSharedValue(0), c0y = useSharedValue(0), z0 = useSharedValue(0);
  const wx = useSharedValue(0), wy = useSharedValue(0);
  const pan = usePanGesture({
    maxPointers: 1,
    onActivate: () => { 'worklet'; cancelAnimation(cx); cancelAnimation(cy); c0x.set(cx.get()); c0y.set(cy.get()); },
    onUpdate: (e) => {
      'worklet';
      const S = TILE * Math.pow(2, z.get());
      cx.set(c0x.get() - e.translationX / S);
      cy.set(Math.max(0, Math.min(1, c0y.get() - e.translationY / S)));
      if (drift()) scheduleOnRN(commitSoon);
    },
    onDeactivate: (e) => {
      'worklet';
      const S = TILE * Math.pow(2, z.get());
      cx.set(withDecay({ velocity: -e.velocityX / S, deceleration: 0.996 }));
      cy.set(withDecay({ velocity: -e.velocityY / S, deceleration: 0.996, clamp: [0, 1] }, (done) => { if (done) scheduleOnRN(commitNow); }));
      scheduleOnRN(commitSoon);
    },
  });
  const pinch = usePinchGesture({
    onActivate: (e) => {
      'worklet';
      cancelAnimation(cx); cancelAnimation(cy); cancelAnimation(z);
      z0.set(z.get());
      const S = TILE * Math.pow(2, z.get());
      wx.set(cx.get() + (e.focalX - W.get() / 2) / S);
      wy.set(cy.get() + (e.focalY - H.get() / 2) / S);
    },
    onUpdate: (e) => {
      'worklet';
      const nz = Math.max(MIN_Z, Math.min(MAX_Z + 0.4, z0.get() + Math.log2(Math.max(0.01, e.scale))));
      const S = TILE * Math.pow(2, nz);
      z.set(nz);
      cx.set(wx.get() - (e.focalX - W.get() / 2) / S);
      cy.set(Math.max(0, Math.min(1, wy.get() - (e.focalY - H.get() / 2) / S)));
      if (drift()) scheduleOnRN(commitSoon);
    },
    onDeactivate: () => {
      'worklet';
      if (z.get() > MAX_Z) z.set(withTiming(MAX_Z, { duration: 180 }));
      scheduleOnRN(commitNow);
    },
  });
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    onActivate: (e) => {
      'worklet';
      const S = TILE * Math.pow(2, z.get());
      const px = cx.get() + (e.x - W.get() / 2) / S, py = cy.get() + (e.y - H.get() / 2) / S;
      const nz = Math.min(MAX_Z, z.get() + 1);
      const S1 = TILE * Math.pow(2, nz);
      const cfg = { duration: 280, easing: Easing.out(Easing.cubic) };
      cx.set(withTiming(px - (e.x - W.get() / 2) / S1, cfg));
      cy.set(withTiming(py - (e.y - H.get() / 2) / S1, cfg));
      z.set(withTiming(nz, cfg, (done) => { if (done) scheduleOnRN(commitNow); }));
    },
  });
  const hit = (x: number, y: number) => {
    if (!onLinePress) return;
    const S = TILE * 2 ** z.get();
    const px = cx.get() + (x - size.w / 2) / S, py = cy.get() + (y - size.h / 2) / S;
    // Every ride that passes under the finger, nearest first: one road often has many rides.
    const near = new Map<string, number>(), lim = (22 / S) ** 2;
    for (const l of world) for (const [a, b] of l.p) {
      const d = (a - px) ** 2 + (b - py) ** 2;
      if (d < lim && d < (near.get(l.id) ?? Infinity)) near.set(l.id, d);
    }
    onLinePress([...near.entries()].sort((m, n) => m[1] - n[1]).map((e) => e[0]));
  };
  const tap = useTapGesture({ onActivate: (e) => { 'worklet'; scheduleOnRN(hit, e.x, e.y); } });
  const gesture = useSimultaneousGestures(pan, pinch, useExclusiveGestures(doubleTap, tap));

  // Reads the committed view from this render (not from shared values), so new
  // tile positions and the transform change in the same frame: no jump.
  const { Z: vZ, cx: vx, cy: vy } = v;
  const layer = useAnimatedStyle(() => {
    const S = TILE * Math.pow(2, vZ);
    const k = Math.pow(2, z.get() - vZ);
    return { transform: [{ scale: k }, { translateX: (vx - cx.get()) * S }, { translateY: (vy - cy.get()) * S }] };
  }, [vZ, vx, vy]);

  // ---- what is drawn for the committed view
  const tiles = useMemo(() => (size.w ? tilesFor(v, size.w, size.h, v.Z) : []), [v, size]);
  const under = useMemo(() => (size.w ? tilesFor(v, size.w * 2.2, size.h * 2.2, Math.max(MIN_Z, v.Z - 2)) : []), [v, size]);
  const paths = useMemo(() => {
    if (!size.w) return { old: '', fresh: '' };
    const S = TILE * 2 ** v.Z;
    const bw = size.w * (1 + 2 * MARGIN), bh = size.h * (1 + 2 * MARGIN);
    const out = { old: '', fresh: '' };
    for (const l of world) {
      let d = '', lastX = NaN, lastY = NaN, pen = false;
      for (const [a, b] of l.p) {
        const x = (a - v.cx) * S + bw / 2, y = (b - v.cy) * S + bh / 2;
        const inside = x > -50 && y > -50 && x < bw + 50 && y < bh + 50;
        if (!inside) { pen = false; continue; }
        if (pen && Math.abs(x - lastX) < 1.5 && Math.abs(y - lastY) < 1.5) continue;
        d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
        lastX = x; lastY = y; pen = true;
      }
      if (l.style === 'new') out.fresh += d; else out.old += d;
    }
    return out;
  }, [world, v, size]);
  const bw = size.w * (1 + 2 * MARGIN), bh = size.h * (1 + 2 * MARGIN);

  return (
    <View style={[{ backgroundColor: colors.mapBackground, overflow: 'hidden' }, style]} onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}>
      <GestureDetector gesture={gesture}>
        <View style={StyleSheet.absoluteFill} collapsable={false}>
          {size.w > 0 && (
            <Animated.View style={[styles.layer, { left: size.w / 2, top: size.h / 2 }, layer]}>
              {under.map((t) => <Tile key={`u${t.key}`} t={t} />)}
              {tiles.map((t) => <Tile key={t.key} t={t} />)}
              {dark && <View pointerEvents="none" style={{ position: 'absolute', left: -bw, top: -bh, width: bw * 2, height: bh * 2, backgroundColor: 'rgba(12,14,13,0.45)' }} />}
              <Svg width={bw} height={bh} style={{ position: 'absolute', left: -bw / 2, top: -bh / 2 }} pointerEvents="none">
                <Path d={paths.old + paths.fresh} stroke={dark ? '#0B0C0B' : '#FFFFFF'} strokeOpacity={0.85} strokeWidth={6.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                <Path d={paths.old} stroke={lineColors.old} strokeWidth={3.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
                <Path d={paths.fresh} stroke={lineColors.new} strokeWidth={3.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
              </Svg>
            </Animated.View>
          )}
        </View>
      </GestureDetector>
      <Pressable onPress={() => fitAll(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Show all my rides"
        style={[styles.fit, { backgroundColor: dark ? 'rgba(20,22,21,0.9)' : 'rgba(255,255,255,0.95)' }]}>
        <Icon name="scan-outline" size={18} color={colors.text} />
      </Pressable>
      <View pointerEvents="none" style={[styles.credit, { backgroundColor: dark ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.75)' }]}>
        <Text variant="caption" tone="secondary" style={{ fontSize: 9, lineHeight: 12 }}>© OpenStreetMap contributors</Text>
      </View>
    </View>
  );
}

type T = { key: string; uri: string; left: number; top: number; size: number };

/** Tiles at zoom zt covering a w×h box around the committed centre, placed in zoom-Z pixels. */
function tilesFor(v: View0, w: number, h: number, zt: number): T[] {
  const S = TILE * 2 ** v.Z;
  const f = 2 ** (v.Z - zt); // one tile at zt covers f tiles' width at Z
  const size = TILE * f;
  const n = 2 ** zt;
  const bw = w * (1 + 2 * MARGIN), bh = h * (1 + 2 * MARGIN);
  const x0 = v.cx * S - bw / 2, y0 = v.cy * S - bh / 2;
  const out: T[] = [];
  const zz = Math.min(OSM_MAX, zt);
  for (let tx = Math.floor(x0 / size); tx <= Math.floor((x0 + bw) / size); tx++) {
    for (let ty = Math.floor(y0 / size); ty <= Math.floor((y0 + bh) / size); ty++) {
      if (ty < 0 || ty >= n) continue;
      const x = ((tx % n) + n) % n;
      out.push({ key: `${zz}/${x}/${ty}/${tx}`, uri: `https://tile.openstreetmap.org/${zz}/${x}/${ty}.png`, left: tx * size - v.cx * S, top: ty * size - v.cy * S, size });
    }
  }
  return out;
}

function Tile({ t }: { t: T }) {
  return <Image source={{ uri: t.uri, headers: HEADERS }} fadeDuration={0} style={{ position: 'absolute', left: t.left, top: t.top, width: t.size + 0.5, height: t.size + 0.5 }} accessibilityIgnoresInvertColors />;
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', width: 0, height: 0, overflow: 'visible' },
  fit: { position: 'absolute', right: 12, top: 12, width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  credit: { position: 'absolute', right: 6, bottom: 6, paddingHorizontal: 5, paddingVertical: 1, borderRadius: 4 },
});
