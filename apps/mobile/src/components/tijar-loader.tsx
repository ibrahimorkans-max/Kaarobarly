import { useEffect, useId, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Platform, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { BRAND, MARK_RATIO, MarkPart } from './logo';

const NATIVE = Platform.OS !== 'web';

/** Whether the phone asks for less motion (loaders then hold still). */
function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((r) => alive && setReduce(!!r));
    return () => {
      alive = false;
    };
  }, []);
  return reduce;
}

/** A looping 0 → 1 value. */
function useLoop(ms: number, still: boolean, easing = Easing.linear) {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: ms, easing, useNativeDriver: NATIVE }));
    loop.start();
    return () => loop.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [still, ms]);
  return v;
}

/**
 * A 3/4 ring whose leading end is the Tijar arrow head, the same arrow that tops the logo.
 * Rotating it reads as "moving up and onward" instead of a generic spinner.
 */
function ArrowRing({ size, stroke, color }: { size: number; stroke: number; color?: string }) {
  const id = useId().replace(/:/g, '');
  const c = size / 2;
  const head = stroke * 2.2;
  const r = c - head / 2 - 1;
  const start = -Math.PI / 2;
  const end = start + Math.PI * 1.5;
  const pt = (a: number, rr = r) => [c + rr * Math.cos(a), c + rr * Math.sin(a)];
  const [sx, sy] = pt(start);
  const [ex, ey] = pt(end);
  // arrow head at the leading end, pointing along the clockwise tangent
  const tx = -Math.sin(end);
  const ty = Math.cos(end);
  const tip = [ex + tx * head, ey + ty * head];
  const [ox, oy] = pt(end, r + head / 2);
  const [ix, iy] = pt(end, r - head / 2);
  const paint = color ?? `url(#${id}g)`;
  return (
    <Svg width={size} height={size}>
      {!color && (
        <Defs>
          <LinearGradient id={`${id}g`} x1="0" y1={size} x2={size} y2="0" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={BRAND.navy} stopOpacity={0.15} />
            <Stop offset="0.55" stopColor={BRAND.green} />
            <Stop offset="1" stopColor={BRAND.mint} />
          </LinearGradient>
        </Defs>
      )}
      <Path d={`M${sx} ${sy} A${r} ${r} 0 1 1 ${ex} ${ey}`} stroke={paint} strokeWidth={stroke} strokeLinecap="round" fill="none" />
      <Path d={`M${ox} ${oy} L${tip[0]} ${tip[1]} L${ix} ${iy} Z`} fill={color ?? BRAND.mint} />
    </Svg>
  );
}

/** Small Tijar spinner for buttons and inline waits: the arrow ring turning. */
export function TijarSpinner({ size = 20, color }: { size?: number; color?: string }) {
  const still = useReduceMotion();
  const turn = useLoop(800, still);
  return (
    <Animated.View
      accessibilityRole="progressbar"
      accessibilityLabel="Loading"
      style={{ width: size, height: size, transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
      <ArrowRing size={size} stroke={Math.max(2, size / 9)} color={color} />
    </Animated.View>
  );
}

/**
 * The Tijar page loader: the mark builds itself (stem rises, crossbar sweeps in, arrow shoots up),
 * holds, then fades and starts again, while the arrow ring circles it.
 */
export function TijarLoader({ size = 64, onDark }: { size?: number; onDark?: boolean }) {
  const still = useReduceMotion();
  const turn = useLoop(1100, still);
  const build = useLoop(2000, still, Easing.inOut(Easing.quad));
  const mark = size * 0.52;
  const h = mark * MARK_RATIO;
  const variant = onDark ? 'dark' : 'color';

  const fade = still ? 1 : build.interpolate({ inputRange: [0, 0.82, 0.95, 1], outputRange: [1, 1, 0, 0] });
  const stemY = still ? 0 : build.interpolate({ inputRange: [0, 0.22, 1], outputRange: [mark * 0.35, 0, 0], extrapolate: 'clamp' });
  const stemO = still ? 1 : build.interpolate({ inputRange: [0, 0.18, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' });
  const leafX = still ? 0 : build.interpolate({ inputRange: [0, 0.18, 0.42, 1], outputRange: [-mark * 0.4, -mark * 0.4, 0, 0], extrapolate: 'clamp' });
  const leafO = still ? 1 : build.interpolate({ inputRange: [0, 0.18, 0.36, 1], outputRange: [0, 0, 1, 1], extrapolate: 'clamp' });
  const arrow = still ? 1 : build.interpolate({ inputRange: [0, 0.4, 0.62, 1], outputRange: [0, 0, 1, 1], extrapolate: 'clamp' });
  const arrowMove = Animated.multiply(Animated.add(arrow, -1), mark * 0.45);
  const layer = { position: 'absolute' as const, left: 0, top: 0 };

  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading" style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Animated.View style={{ position: 'absolute', transform: [{ rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}>
        <ArrowRing size={size} stroke={Math.max(2.5, size / 20)} />
      </Animated.View>
      <Animated.View style={{ width: mark, height: h, opacity: fade }}>
        <Animated.View style={[layer, { opacity: stemO, transform: [{ translateY: stemY }] }]}>
          <MarkPart part="stem" size={mark} variant={variant} />
        </Animated.View>
        <Animated.View style={[layer, { opacity: leafO, transform: [{ translateX: leafX }] }]}>
          <MarkPart part="leaf" size={mark} variant={variant} />
        </Animated.View>
        <Animated.View style={[layer, { opacity: arrow, transform: [{ translateX: arrowMove }, { translateY: Animated.multiply(arrowMove, -1) }] }]}>
          <MarkPart part="arrow" size={mark} variant={variant} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}
