import { Animated, Platform } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';

/**
 * The app mark: one road in two tones, a ride you can take alone or share.
 * Drawn on the same 1024 grid as the app icon, so it lines up with the
 * native splash image pixel for pixel.
 */
const ROAD = 'M300 760 H600 A130 130 0 0 0 600 500 H424 A130 130 0 0 1 424 240 H724';
const AnimatedPath = Animated.createAnimatedComponent(Path);

type Props = {
  size: number;
  /** Scale of the glyph inside its box (0.9 matches splash-icon.png). */
  glyph?: number;
  upper?: string;
  lower?: string;
  line?: string;
  /** Animated value for the centre line, so the road can look like it's moving. */
  dashOffset?: Animated.Value | Animated.AnimatedInterpolation<number>;
};

export function Logo({ size, glyph = 0.9, upper = '#FFFFFF', lower = '#BFEBD2', line = '#1A6E45', dashOffset }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <G transform={`translate(512 512) scale(${glyph}) translate(-512 -500)`}>
        <Path d="M300 760 H600 A130 130 0 0 0 600 500 H512" stroke={lower} strokeWidth={150} fill="none" />
        <Circle cx={300} cy={760} r={75} fill={lower} />
        <Path d="M512 500 H424 A130 130 0 0 1 424 240 H724" stroke={upper} strokeWidth={150} fill="none" />
        <Circle cx={724} cy={240} r={75} fill={upper} />
        {dashOffset && Platform.OS !== 'web' ? (
          <AnimatedPath d={ROAD} stroke={line} strokeWidth={20} strokeLinecap="round" fill="none" strokeDasharray="44 40" strokeDashoffset={dashOffset} />
        ) : (
          // Animated SVG props leak a DOM warning on web, so the preview keeps the line still.
          <Path d={ROAD} stroke={line} strokeWidth={20} strokeLinecap="round" fill="none" strokeDasharray="44 40" strokeDashoffset={-20} />
        )}
      </G>
    </Svg>
  );
}
