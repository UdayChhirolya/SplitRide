import { useCallback, useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { fonts } from '@/theme';
import { IntroBike } from './IntroBike';
import { Logo } from './Logo';

export const INTRO_GREEN = '#145635';
const LOGO = 120; // same as imageWidth of expo-splash-screen in app.json

/**
 * Picks up exactly where the native splash leaves off (same green, same logo
 * in the same spot). First the mark lifts and the name rises in; then a small
 * bike rides the S from one end to the other, and once it has arrived the
 * whole layer fades away. About three seconds in all.
 */
export function Intro({ ready, onDone }: { ready: boolean; onDone: () => void }) {
  const [lift] = useState(() => new Animated.Value(0));
  const [name] = useState(() => new Animated.Value(0));
  const [out] = useState(() => new Animated.Value(0));
  const [arrived, setArrived] = useState(false);
  const [shown, setShown] = useState(false);
  const bikeDone = useCallback(() => setArrived(true), []);

  useEffect(() => {
    if (!ready) return;
    const ease = Easing.bezier(0.22, 1, 0.36, 1);
    Animated.parallel([
      Animated.timing(lift, { toValue: 1, duration: 520, easing: ease, useNativeDriver: true }),
      Animated.timing(name, { toValue: 1, duration: 480, delay: 140, easing: ease, useNativeDriver: true }),
    ]).start(() => setShown(true));
  }, [ready, lift, name]);

  // Leave a moment after the bike reaches the end of the road.
  useEffect(() => {
    if (!arrived) return;
    Animated.sequence([
      Animated.delay(380),
      Animated.timing(out, { toValue: 1, duration: 320, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start(() => onDone());
  }, [arrived, out, onDone]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.root, { opacity: out.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }]}
    >
      <Animated.View
        style={{
          transform: [
            { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [0, -26] }) },
            { scale: Animated.add(lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }), out.interpolate({ inputRange: [0, 1], outputRange: [0, 0.25] })) },
          ],
        }}
      >
        <Logo size={LOGO} />
        <IntroBike size={LOGO} start={shown} onDone={bikeDone} />
      </Animated.View>
      <View style={styles.nameSlot}>
        <Animated.Text
          style={[styles.name, { opacity: name, transform: [{ translateY: name.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }]}
        >
          SplitRide
        </Animated.Text>
        <Animated.Text style={[styles.tag, { opacity: name.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, 0, 0.72] }) }]}>
          Track every ride. Split the fuel fairly.
        </Animated.Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: INTRO_GREEN, alignItems: 'center', justifyContent: 'center', zIndex: 100 },
  nameSlot: { position: 'absolute', top: '50%', marginTop: 50, alignItems: 'center', gap: 6 },
  name: { fontFamily: fonts.bold, fontSize: 30, letterSpacing: -0.8, color: '#FFFFFF' },
  tag: { fontFamily: fonts.medium, fontSize: 14, color: '#DDF3E6' },
});
