import { Children, isValidElement, useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Animated, Easing } from 'react-native';

/** Fades a block up into place. Skipped when the phone asks for reduced motion. */
export function Reveal({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((reduce) => {
        if (cancelled) return;
        if (reduce) v.setValue(1);
        else Animated.timing(v, { toValue: 1, duration: 420, delay, easing: Easing.bezier(0.22, 1, 0.36, 1), useNativeDriver: true }).start();
      });
    return () => { cancelled = true; };
  }, [v, delay]);
  return (
    <Animated.View style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) }] }}>
      {children}
    </Animated.View>
  );
}

/** Each direct child arrives a beat after the one above it. */
export function Stagger({ children, step = 45, max = 8 }: { children: ReactNode; step?: number; max?: number }) {
  let i = 0;
  return Children.map(children, (child) => {
    if (!isValidElement(child)) return child;
    const delay = Math.min(i++, max) * step;
    // Children.map keys each wrapper by its slot, so cards that appear later do not re-animate the rest.
    return <Reveal delay={delay}>{child}</Reveal>;
  });
}
