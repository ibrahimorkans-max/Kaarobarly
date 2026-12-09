import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, Platform, View } from 'react-native';
import Svg, { Ellipse, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { IconBtn, Row } from '@/components/ui';
import { useTheme } from '@/lib/app-context';
import { FIELD_BY_KEY, showMeasure, type BodyView, type MeasureUnit } from '@/lib/shared';

// The silhouettes share the coordinates of the measurement lines in the shared tailor module
// (body centred on x = 160, head at the top, feet at y ≈ 610).
const FRONT_BODY =
  'M148 88 L172 88 L172 104 Q200 110 228 120 Q238 126 240 150 L266 322 L252 334 L226 190 L220 178 L212 250 Q222 280 220 300 L216 336 L210 600 L172 604 L168 600 L162 340 L158 340 L152 600 L148 604 L110 600 L104 336 L100 300 Q98 280 108 250 L100 178 L94 190 L68 334 L54 322 L80 150 Q82 126 92 120 Q120 110 148 104 Z';
const SIDE_BODY =
  'M154 88 L176 88 L178 104 Q194 112 196 132 Q200 156 198 176 Q194 210 190 248 Q198 278 198 300 L194 340 L188 600 L192 610 L150 610 L146 600 L138 340 L130 300 Q128 276 134 248 Q130 210 132 176 Q130 140 140 118 Q148 108 152 104 Z';
const SIDE_ARM = 'M162 124 Q178 120 182 140 L192 326 L178 332 L166 190 Z';

export interface DiagramProps {
  view: BodyView;
  fields: string[];
  values: Record<string, number>;
  unit: MeasureUnit;
  selected: string | null;
  warn: string[];
  onSelect: (key: string) => void;
  height?: number;
}

/** The body with a line and a live label for each measurement; tap a line or its label to edit it. Zoom with the buttons, drag to move. */
export function BodyDiagram({ view, fields, values, unit, selected, warn, onSelect, height = 460 }: DiagramProps) {
  const th = useTheme();
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: 160, y: 320 });
  const start = useRef(center);
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0, w: 1, h: 1 });
  const W = 500 / zoom;
  const H = 640 / zoom;
  const vb = `${center.x - W / 2} ${center.y - H / 2} ${W} ${H}`;
  const fs = 13 / Math.sqrt(zoom);

  // where each line and its label are, in drawing units (used to draw and to find what was tapped)
  const items = fields
    .map((key) => ({ key, f: FIELD_BY_KEY[key] }))
    .filter((x) => x.f?.lines[view])
    .map(({ key, f }) => {
      const l = f.lines[view]!;
      const v = values[key];
      const has = v !== undefined && v > 0;
      const vertical = Math.abs(l.x2 - l.x1) < Math.abs(l.y2 - l.y1);
      const lx = l.label === 'r' ? Math.max(l.x1, l.x2) + 7 : Math.min(l.x1, l.x2) - 7;
      const ly = vertical ? (l.y1 + l.y2) / 2 : (l.y1 + l.y2) / 2 + 4;
      const anchor: 'start' | 'end' = l.label === 'r' ? 'start' : 'end';
      const label = `${f.label} ${has ? showMeasure(v, unit) : '–'}`;
      const tw = label.length * fs * 0.56;
      return { key, l, has, lx, ly, anchor, label, tw };
    });

  // svg presses are unreliable in browsers, so a tap is matched to the nearest line or label here
  function hit(px: number, py: number) {
    const { w, h } = origin.current;
    const s = Math.min(w / W, h / H);
    const x = center.x - W / 2 + (px - (w - W * s) / 2) / s;
    const y = center.y - H / 2 + (py - (h - H * s) / 2) / s;
    let best: { key: string; d: number } | null = null;
    for (const it of items) {
      const { l } = it;
      const d1 = segDist(x, y, l.x1, l.y1, l.x2, l.y2);
      const x0 = it.anchor === 'start' ? it.lx : it.lx - it.tw;
      const inLabel = x >= x0 - 4 && x <= x0 + it.tw + 4 && y >= it.ly - fs - 2 && y <= it.ly + 4;
      const d = inLabel ? 0 : d1;
      if (!best || d < best.d) best = { key: it.key, d };
    }
    if (best && best.d <= 22 / Math.sqrt(zoom)) onSelect(best.key);
  }

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_e, g) => zoom > 1 && Math.abs(g.dx) + Math.abs(g.dy) > 6,
        onPanResponderGrant: () => {
          start.current = center;
          box.current?.measure((_x, _y, w, h, pageX, pageY) => (origin.current = { x: pageX, y: pageY, w, h }));
        },
        onPanResponderMove: (_e, g) => {
          if (zoom <= 1) return;
          const k = W / Math.max(1, origin.current.w);
          setCenter({ x: clamp(start.current.x - g.dx * k, -40, 360), y: clamp(start.current.y - g.dy * k, 40, 600) });
        },
        onPanResponderRelease: (e, g) => {
          if (Math.abs(g.dx) + Math.abs(g.dy) > 6) return;
          hit(e.nativeEvent.pageX - origin.current.x, e.nativeEvent.pageY - origin.current.y);
        },
      }),
    [zoom, center, W, items], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const ink = th.dark ? '#2B4652' : '#DCE6E5';
  const edge = th.dark ? '#46636F' : '#B6C6C4';

  return (
    <View style={{ borderRadius: 14, backgroundColor: th.input, overflow: 'hidden' }}>
      <View
        ref={box}
        {...pan.panHandlers}
        onLayout={() => box.current?.measure((_x, _y, w, h, pageX, pageY) => (origin.current = { x: pageX, y: pageY, w, h }))}
        style={[{ height }, Platform.OS === 'web' && ({ userSelect: 'none', cursor: 'pointer' } as object)]}>
        <Svg width="100%" height="100%" viewBox={vb} preserveAspectRatio="xMidYMid meet">
          {/* body */}
          <G>
            {view === 'side' ? (
              <>
                <Ellipse cx={166} cy={58} rx={24} ry={31} fill={ink} stroke={edge} strokeWidth={1.5} />
                <Path d={SIDE_BODY} fill={ink} stroke={edge} strokeWidth={1.5} />
                <Path d={SIDE_ARM} fill={ink} stroke={edge} strokeWidth={1.5} />
              </>
            ) : (
              <>
                <Ellipse cx={160} cy={58} rx={26} ry={32} fill={ink} stroke={edge} strokeWidth={1.5} />
                <Path d={FRONT_BODY} fill={ink} stroke={edge} strokeWidth={1.5} />
                <Line x1={160} y1={340} x2={160} y2={600} stroke={edge} strokeWidth={1} />
                {view === 'back' && <Line x1={160} y1={104} x2={160} y2={300} stroke={edge} strokeWidth={1} strokeDasharray="4 4" />}
                {view === 'front' && <Path d="M150 104 L160 120 L170 104" fill="none" stroke={edge} strokeWidth={1.2} />}
              </>
            )}
          </G>
          {/* measurement lines */}
          {items.map(({ key, l, has, lx, ly, anchor, label, tw }) => {
            const on = selected === key;
            const color = on ? th.primary : warn.includes(key) ? th.warn : has ? th.info : th.sub;
            return (
              <G key={key}>
                <Line x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} stroke={color} strokeWidth={on ? 4 : 2.2} strokeDasharray={has ? undefined : '5 4'} strokeLinecap="round" />
                <Ellipse cx={l.x1} cy={l.y1} rx={on ? 5 : 3.5} ry={on ? 5 : 3.5} fill={color} />
                <Ellipse cx={l.x2} cy={l.y2} rx={on ? 5 : 3.5} ry={on ? 5 : 3.5} fill={color} />
                {on && <Rect x={anchor === 'start' ? lx - 4 : lx - tw - 4} y={ly - fs - 1} width={tw + 8} height={fs + 7} rx={5} fill={th.card} opacity={0.92} />}
                <SvgText x={lx} y={ly} fontFamily={Platform.OS === 'web' ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : undefined} fontSize={fs} fontWeight={on ? '700' : '600'} fill={color} textAnchor={anchor}>
                  {label}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      <Row gap={6} style={{ position: 'absolute', right: 8, top: 8 }}>
        <IconBtn icon="remove" label="Zoom out" onPress={() => setZoom((z) => Math.max(1, z / 1.5))} />
        <IconBtn icon="add" label="Zoom in" onPress={() => setZoom((z) => Math.min(4, z * 1.5))} />
        <IconBtn
          icon="scan-outline"
          label="Fit the whole body"
          onPress={() => {
            setZoom(1);
            setCenter({ x: 160, y: 320 });
          }}
        />
      </Row>
    </View>
  );
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Distance from a point to a line segment. */
function segDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = dx || dy ? clamp(((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy), 0, 1) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
