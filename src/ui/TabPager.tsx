import Ionicons from '@expo/vector-icons/Ionicons';
import { BlurTargetView, BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { TabSlot, useTabTrigger } from 'expo-router/ui';
import { useNavigatorContext } from 'expo-router/build/views/Navigator';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fonts, useTheme } from '@/theme';

type IconName = keyof typeof Ionicons.glyphMap;
export const TAB_ROUTES: { name: string; href: '/' | '/rides' | '/fuel' | '/money'; title: string; icon: IconName; iconOn: IconName }[] = [
  { name: 'index', href: '/', title: 'Home', icon: 'speedometer-outline', iconOn: 'speedometer' },
  { name: 'rides', href: '/rides', title: 'Rides', icon: 'map-outline', iconOn: 'map' },
  { name: 'fuel', href: '/fuel', title: 'Fuel', icon: 'water-outline', iconOn: 'water' },
  { name: 'money', href: '/money', title: 'Money', icon: 'wallet-outline', iconOn: 'wallet' },
];

const BAR_H = 58;
const BAR_GAP = 10;
const SIDE = 22;
const PAD = 4;
const LAST = TAB_ROUTES.length - 1;
const isWeb = Platform.OS === 'web';
const tick = () => { if (!isWeb) Haptics.selectionAsync().catch(() => undefined); };

// Quick and settled, with no wobble at the end.
const SPRING = { stiffness: 320, damping: 34, mass: 0.9, overshootClamping: true } as const;

/** Space a tab screen leaves at the bottom so its last row clears the floating bar. */
export function useTabBarSpace() {
  const insets = useSafeAreaInsets();
  return BAR_H + BAR_GAP + Math.max(insets.bottom, isWeb ? 8 : 0) + 20;
}

/**
 * The four tabs as pages side by side. Swipe left or right to move between
 * them (the page follows the finger, with a tick at each page), or tap the
 * floating glass bar. The drag and the bar's highlight run on the UI thread,
 * and the tab only changes once the slide has settled, so nothing re-renders
 * mid-motion.
 */
export function TabPager() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { colors, dark } = useTheme();
  const { getTrigger, switchTab } = useTabTrigger({ name: 'index' });
  const found = TAB_ROUTES.findIndex((r) => getTrigger(r.name)?.isFocused);
  const index = found < 0 ? 0 : found;

  // Load every tab up front, so a swipe never slides onto a blank page.
  const { navigation } = useNavigatorContext();
  useEffect(() => {
    for (const r of TAB_ROUTES) navigation.dispatch({ type: 'PRELOAD', payload: { name: r.name } });
  }, [navigation]);

  const pos = useSharedValue(index);
  const w = useSharedValue(width);
  const start = useSharedValue(index);
  const shown = useSharedValue(index);
  const current = useSharedValue(index);
  const dragging = useSharedValue(false);

  const live = useRef({ switchTab, index });
  useLayoutEffect(() => {
    live.current.switchTab = switchTab;
    live.current.index = index;
  });
  useEffect(() => { w.set(width); }, [width, w]);

  /** Called once the slide has settled on page `to`. */
  const commit = (to: number) => {
    if (to !== live.current.index) live.current.switchTab(TAB_ROUTES[to].name, {});
  };

  // A link, the back button or a tap changed the tab: glide there.
  useEffect(() => {
    current.set(index);
    if (dragging.get()) return;
    shown.set(index);
    if (Math.abs(pos.get() - index) > 0.001) pos.set(withSpring(index, SPRING));
  }, [index, current, dragging, pos, shown]);

  const go = (to: number) => {
    if (to === index) { pos.set(withSpring(to, SPRING)); return; }
    tick();
    shown.set(to);
    pos.set(withSpring(to, SPRING, (finished) => {
      'worklet';
      if (finished) scheduleOnRN(commit, to);
    }));
  };

  const pan = usePanGesture({
    // Only clearly sideways drags: vertical scrolling stays with the page.
    activeOffsetX: [-12, 12],
    failOffsetY: [-14, 14],
    onActivate: () => {
      'worklet';
      dragging.set(true);
      cancelAnimation(pos);
      start.set(pos.get());
    },
    onUpdate: (e) => {
      'worklet';
      let p = start.get() - e.translationX / w.get();
      if (p < 0) p = -Math.pow(-p, 0.7) * 0.3; // rubber band at the ends
      if (p > LAST) p = LAST + Math.pow(p - LAST, 0.7) * 0.3;
      pos.set(p);
      const near = Math.max(0, Math.min(LAST, Math.round(p)));
      if (near !== shown.get()) { shown.set(near); scheduleOnRN(tick); }
    },
    onDeactivate: (e) => {
      'worklet';
      dragging.set(false);
      const from = current.get();
      const projected = pos.get() - (e.velocityX / w.get()) * 0.22;
      const to = Math.max(0, Math.min(LAST, Math.max(from - 1, Math.min(from + 1, Math.round(projected)))));
      if (to !== shown.get()) { shown.set(to); if (to !== from) scheduleOnRN(tick); }
      pos.set(withSpring(to, { ...SPRING, velocity: -e.velocityX / w.get() }, (finished) => {
        'worklet';
        if (finished) scheduleOnRN(commit, to);
      }));
    },
  });

  const pageStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -pos.get() * w.get() }] }));

  const target = useRef<ComponentRef<typeof View>>(null);
  const barWidth = width - SIDE * 2;
  const item = (barWidth - PAD * 2) / TAB_ROUTES.length;
  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: PAD + interpolate(pos.get(), [0, LAST], [0, item * LAST], Extrapolation.CLAMP) }],
  }));
  // The blur needs its target on screen first.
  const [ready, setReady] = useState(false);

  return (
    <View style={{ flex: 1, backgroundColor: colors.background, overflow: 'hidden' }}>
      <BlurTargetView ref={target} style={{ flex: 1 }} onLayout={() => setReady(true)}>
        <GestureDetector gesture={pan}>
          <Animated.View style={[{ flex: 1, flexDirection: 'row', width: width * TAB_ROUTES.length }, pageStyle, isWeb && ({ userSelect: 'none' } as object)]}>
            <TabSlot
              detachInactiveScreens={false}
              style={{ flexDirection: 'row' }}
              renderFn={(descriptor, { isFocused }) => (
                <View
                  key={descriptor.route.key}
                  // Placed by name: the router's route order is not the tab order.
                  style={[StyleSheet.absoluteFill, { left: Math.max(0, TAB_ROUTES.findIndex((r) => r.name === descriptor.route.name)) * width, width, backgroundColor: colors.background }]}
                  importantForAccessibility={isFocused ? 'auto' : 'no-hide-descendants'}
                  aria-hidden={!isFocused}
                >
                  {descriptor.render()}
                </View>
              )}
            />
          </Animated.View>
        </GestureDetector>
      </BlurTargetView>

      <View
        pointerEvents="box-none"
        style={[styles.barWrap, {
          left: SIDE, right: SIDE, bottom: Math.max(insets.bottom, isWeb ? 8 : 0) + BAR_GAP,
          // A soft lift so the bar reads apart from a light page.
          boxShadow: dark
            ? '0 10px 28px rgba(0,0,0,0.45), 0 1px 2px rgba(0,0,0,0.35)'
            : '0 10px 28px rgba(23,25,24,0.12), 0 2px 6px rgba(23,25,24,0.07)',
        }]}
      >
        <View style={[styles.bar, { borderColor: dark ? 'rgba(255,255,255,0.09)' : 'rgba(23,25,24,0.07)' }]}>
          {ready && (
            <BlurView
              intensity={dark ? 40 : 60}
              tint={dark ? 'dark' : 'light'}
              blurTarget={target}
              blurMethod="dimezisBlurViewSdk31Plus"
              blurReductionFactor={3}
              style={StyleSheet.absoluteFill}
            />
          )}
          <View style={[StyleSheet.absoluteFill, { backgroundColor: dark ? 'rgba(34,36,35,0.72)' : 'rgba(255,255,255,0.78)' }]} />
          <Animated.View
            style={[styles.highlight, {
              width: item,
              backgroundColor: dark ? 'rgba(205,224,200,0.14)' : 'rgba(31,122,77,0.10)',
            }, pillStyle]}
          />
          {TAB_ROUTES.map((r, i) => (
            <TabItem key={r.name} i={i} pos={pos} width={item} selected={i === index} onPress={() => go(i)} />
          ))}
        </View>
      </View>
    </View>
  );
}

function TabItem({ i, pos, width, selected, onPress }: { i: number; pos: SharedValue<number>; width: number; selected: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const r = TAB_ROUTES[i];
  const on = useAnimatedStyle(() => ({ opacity: interpolate(pos.get(), [i - 1, i, i + 1], [0, 1, 0], Extrapolation.CLAMP) }));
  const off = useAnimatedStyle(() => ({ opacity: interpolate(pos.get(), [i - 1, i, i + 1], [1, 0, 1], Extrapolation.CLAMP) }));
  const lift = useAnimatedStyle(() => ({ transform: [{ scale: interpolate(pos.get(), [i - 1, i, i + 1], [1, 1.05, 1], Extrapolation.CLAMP) }] }));
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected }}
      accessibilityLabel={r.title}
      style={[styles.item, { width }]}
    >
      <Animated.View style={[{ alignItems: 'center', gap: 1 }, lift]}>
        <View style={styles.icon}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, off]}>
            <Ionicons name={r.icon} size={21} color={colors.textSecondary} />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, styles.center, on]}>
            <Ionicons name={r.iconOn} size={21} color={colors.brand} />
          </Animated.View>
        </View>
        <View>
          <Animated.Text style={[styles.label, { color: colors.textSecondary }, off]}>{r.title}</Animated.Text>
          <Animated.Text style={[styles.label, styles.labelOn, { color: colors.brand }, on]}>{r.title}</Animated.Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  barWrap: { position: 'absolute', borderRadius: BAR_H / 2 },
  bar: {
    height: BAR_H, borderRadius: BAR_H / 2, flexDirection: 'row', alignItems: 'center', paddingHorizontal: PAD,
    overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth * 2,
  },
  highlight: { position: 'absolute', left: 0, top: PAD, bottom: PAD, borderRadius: (BAR_H - PAD * 2) / 2 },
  item: { height: '100%', alignItems: 'center', justifyContent: 'center' },
  icon: { width: 24, height: 24 },
  center: { alignItems: 'center', justifyContent: 'center' },
  label: { fontFamily: fonts.semibold, fontSize: 10.5, letterSpacing: 0.1 },
  labelOn: { position: 'absolute', left: 0, right: 0, textAlign: 'center' },
});
