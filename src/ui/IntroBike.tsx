import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';

/**
 * A small motorbike that rides the centre line of the S, from the bottom
 * end to the top end, leaning into the bends and turning round at each one.
 * Positions are sampled along the logo's road once, so the whole ride runs
 * on the native thread as plain interpolations.
 */

const GLYPH = 0.9; // must match Logo's default glyph scale
const SAMPLES = 72;

type Pt = { x: number; y: number; dx: number; dy: number };

/** The road's centre line in the logo's 1024 grid, by distance along it. */
function roadAt(d: number): Pt {
  const R = 130;
  const arc = Math.PI * R;
  const segs = [300, arc, 176, arc, 300];
  let s = Math.max(0, d);
  for (let i = 0; i < segs.length; i++) {
    if (s <= segs[i] || i === segs.length - 1) {
      const f = Math.min(s, segs[i]);
      const p = f / R;
      switch (i) {
        case 0: return { x: 300 + f, y: 760, dx: 1, dy: 0 };
        case 1: return { x: 600 + R * Math.sin(p), y: 630 + R * Math.cos(p), dx: Math.cos(p), dy: -Math.sin(p) };
        case 2: return { x: 600 - f, y: 500, dx: -1, dy: 0 };
        case 3: return { x: 424 - R * Math.sin(p), y: 370 + R * Math.cos(p), dx: -Math.cos(p), dy: -Math.sin(p) };
        default: return { x: 424 + f, y: 240, dx: 1, dy: 0 };
      }
    }
    s -= segs[i];
  }
  return { x: 724, y: 240, dx: 1, dy: 0 };
}
const ROAD_LENGTH = 300 + Math.PI * 130 + 176 + Math.PI * 130 + 300;

function track(size: number, bike: number) {
  const k = size / 1024;
  const input: number[] = [];
  const x: number[] = [];
  const y: number[] = [];
  const rot: string[] = [];
  const flip: number[] = [];
  for (let i = 0; i <= SAMPLES; i++) {
    const u = i / SAMPLES;
    const p = roadAt(u * ROAD_LENGTH);
    input.push(u);
    x.push(((p.x - 512) * GLYPH + 512) * k - bike / 2);
    y.push(((p.y - 500) * GLYPH + 512) * k - bike / 2 - 1.5);
    // Keep the bike upright: face the way it is going, lean at most 34°.
    const deg = (Math.atan2(p.dy, p.dx) * 180) / Math.PI;
    let lean = p.dx >= 0 ? deg : deg - 180;
    if (lean < -180) lean += 360;
    if (lean > 180) lean -= 360;
    rot.push(`${Math.max(-34, Math.min(34, lean))}deg`);
    flip.push(Math.max(-1, Math.min(1, p.dx * 3)));
  }
  return { input, x, y, rot, flip };
}

export function IntroBike({ size, start, onDone, duration = 1900 }: { size: number; start: boolean; onDone?: () => void; duration?: number }) {
  const bike = Math.round(size * 0.16);
  const [t] = useState(() => new Animated.Value(0));
  const [path] = useState(() => track(size, bike));

  useEffect(() => {
    if (!start) return;
    const a = Animated.timing(t, { toValue: 1, duration, delay: 150, easing: Easing.bezier(0.42, 0, 0.3, 1), useNativeDriver: true });
    a.start(() => onDone?.());
    return () => a.stop();
  }, [start, t, duration, onDone]);

  const style = {
    opacity: t.interpolate({ inputRange: [0, 0.06, 1], outputRange: [0, 1, 1] }),
    transform: [
      { translateX: t.interpolate({ inputRange: path.input, outputRange: path.x }) },
      { translateY: t.interpolate({ inputRange: path.input, outputRange: path.y }) },
      { rotate: t.interpolate({ inputRange: path.input, outputRange: path.rot }) },
      { scaleX: t.interpolate({ inputRange: path.input, outputRange: path.flip }) },
    ],
  };

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { width: size, height: size }]}>
      <Animated.View style={[{ position: 'absolute', left: 0, top: 0, width: bike, height: bike }, style]}>
        <Motorbike size={bike} />
      </Animated.View>
    </View>
  );
}

/** A side-on motorbike with its rider, facing right. */
function Motorbike({ size, color = '#0B3D24' }: { size: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 28 28">
      <Circle cx={6.5} cy={19.5} r={3.9} stroke={color} strokeWidth={3} fill="none" />
      <Circle cx={21.5} cy={19.5} r={3.9} stroke={color} strokeWidth={3} fill="none" />
      {/* frame, tank and seat */}
      <Path d="M6.5 19.5 L10.5 13.2 H17.6 L21.5 19.5" stroke={color} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <Path d="M9.2 13.4 Q11 10.2 15.2 10.6 L18.4 12.6 L17.6 13.6 H9.6 Z" fill={color} />
      <Path d="M18.6 12.4 L20.6 9.2 H23" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      {/* rider */}
      <Circle cx={14.6} cy={4.6} r={2.3} fill={color} />
      <Path d="M14 7.4 L12.4 11.2 M13.6 8.4 L18.8 9.6" stroke={color} strokeWidth={2.2} strokeLinecap="round" fill="none" />
    </Svg>
  );
}
