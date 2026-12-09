import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { PanResponder, Platform, View } from 'react-native';
import Svg, { Circle, G, Path, Rect, Text as SvgText } from 'react-native-svg';
import { shade } from '@/components/garment-preview';
import { IconBtn, Row } from '@/components/ui';
import { useTheme } from '@/lib/app-context';
import { FIELD_BY_KEY, showMeasure, type BodyView, type MeasureUnit } from '@/lib/shared';

/*
 * A turnable 3D body drawn with plain SVG, so it runs the same on the web, Android and Windows
 * without a 3D engine. The mannequin is built from rings (an ellipse per height) joined into
 * shaded faces; chest, waist, hip, neck, thigh and knee follow the entered girths. Each
 * measurement is a 3D guide on the body (a ring round it or a line along it) with a live label.
 * Units are inches, y up from the floor, x to the body's left, z out of its front.
 */

type V3 = [number, number, number];
type Scale = 'chest' | 'waist' | 'hip' | 'neck' | 'thigh' | 'knee' | null;
interface Face {
  idx: number[];
  n: V3;
  c: V3;
}
interface Guide {
  key: string;
  pts: V3[];
  nrm: V3[];
  ring: boolean;
  side: 'r' | 'l';
}

const D = 160; // camera distance
const FONT = Platform.OS === 'web' ? 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' : undefined;
const MID = 34; // height the view turns round
const VIEW_YAW: Record<BodyView, number> = { front: 0, back: Math.PI, side: Math.PI / 2 };

// y, half-width, half-depth, which girth stretches it
const TORSO: [number, number, number, Scale][] = [
  [30.6, 3.4, 2.6, 'hip'],
  [32, 6.0, 4.4, 'hip'],
  [34, 7.1, 5.0, 'hip'],
  [36, 7.3, 5.2, 'hip'],
  [39, 6.7, 4.75, 'waist'],
  [41.5, 6.2, 4.4, 'waist'],
  [44, 6.4, 4.6, 'waist'],
  [47, 6.9, 5.0, 'chest'],
  [50, 7.2, 5.3, 'chest'],
  [53, 7.4, 5.0, 'chest'],
  [55.5, 7.6, 4.1, 'chest'],
  [57, 5.8, 3.3, null],
  [58.2, 3.0, 2.6, 'neck'],
  [60, 2.3, 2.3, 'neck'],
  [62, 2.2, 2.3, 'neck'],
];
// y, half-width, half-depth, x of the leg's centre, z shift (feet point forward)
const LEG: [number, number, number, number, number, Scale][] = [
  [35, 3.5, 4.0, 3.75, 0, 'thigh'],
  [30, 3.4, 3.7, 3.85, 0, 'thigh'],
  [25, 2.95, 3.15, 3.7, 0.1, 'thigh'],
  [20.5, 2.35, 2.55, 3.45, 0.2, 'knee'],
  [18, 2.25, 2.5, 3.4, 0.2, 'knee'],
  [13, 2.35, 2.75, 3.35, -0.1, null],
  [8, 1.8, 2.05, 3.25, 0, null],
  [4, 1.3, 1.45, 3.2, 0, null],
  [2.2, 1.5, 2.3, 3.2, 0.8, null],
  [0.4, 1.45, 2.5, 3.2, 1.4, null],
];
// y, x of the arm's centre, half-width, half-depth (the hand is flat)
const ARM: [number, number, number, number][] = [
  [57.4, 7.9, 1.1, 1.1],
  [55.8, 8.4, 2.05, 2.1],
  [52, 8.75, 1.95, 2.0],
  [48, 9.05, 1.75, 1.8],
  [45, 9.3, 1.5, 1.55],
  [41, 9.6, 1.6, 1.6],
  [37, 9.9, 1.35, 1.35],
  [34, 10.1, 1.05, 1.05],
  [32.6, 10.2, 0.62, 1.25],
  [29.8, 10.25, 0.5, 1.0],
  [28.4, 10.3, 0.28, 0.5],
];

const circ = (a: number, b: number) => 2 * Math.PI * Math.sqrt((a * a + b * b) / 2);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const norm = (v: V3): V3 => {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** How much each girth stretches the model, from the entered values (inches or cm). */
function scales(values: Record<string, number>, unit: MeasureUnit) {
  const inch = (k: string) => {
    const v = values[k];
    return v && v > 0 ? (unit === 'cm' ? v / 2.54 : v) : 0;
  };
  const k = (v: number, base: number) => (v ? clamp(v / base, 0.72, 1.5) : 1);
  return {
    chest: k(inch('chest'), circ(7.2, 5.3)),
    waist: k(inch('waist') || inch('trouser_waist'), circ(6.2, 4.4)),
    hip: k(inch('hip') || inch('trouser_hip'), circ(7.3, 5.2)),
    neck: k(inch('neck'), circ(2.3, 2.3)),
    thigh: k(inch('thigh'), circ(3.4, 3.7)),
    knee: k(inch('knee'), circ(2.3, 2.5)),
  } as Record<Exclude<Scale, null>, number>;
}

function build(values: Record<string, number>, unit: MeasureUnit) {
  const s = scales(values, unit);
  const f = (k: Scale) => (k ? s[k] : 1);
  const verts: V3[] = [];
  const faces: Face[] = [];

  type Ring = { c: V3; rx: number; rz: number };
  function tube(rings: Ring[], segs: number, capTop = true, capBottom = true) {
    const base = verts.length;
    for (const r of rings)
      for (let j = 0; j < segs; j++) {
        const a = (2 * Math.PI * j) / segs;
        verts.push([r.c[0] + r.rx * Math.cos(a), r.c[1], r.c[2] + r.rz * Math.sin(a)]);
      }
    for (let i = 0; i < rings.length - 1; i++) {
      const A = rings[i];
      const B = rings[i + 1];
      const dy = B.c[1] - A.c[1] || 0.001;
      const ny = -((B.rx + B.rz) / 2 - (A.rx + A.rz) / 2) / dy;
      for (let j = 0; j < segs; j++) {
        const j2 = (j + 1) % segs;
        const idx = [base + i * segs + j, base + i * segs + j2, base + (i + 1) * segs + j2, base + (i + 1) * segs + j];
        const am = (2 * Math.PI * (j + 0.5)) / segs;
        const rx = (A.rx + B.rx) / 2;
        const rz = (A.rz + B.rz) / 2;
        const radial = norm([rz * Math.cos(am), 0, rx * Math.sin(am)]);
        const n = norm([radial[0], Math.sign(dy) * ny, radial[2]]);
        faces.push({ idx, n, c: centre(idx) });
      }
    }
    const cap = (i: number, up: boolean) => {
      const idx = Array.from({ length: segs }, (_, j) => base + i * segs + j);
      faces.push({ idx, n: [0, up ? 1 : -1, 0], c: centre(idx) });
    };
    const top = rings[0].c[1] > rings[rings.length - 1].c[1] ? 0 : rings.length - 1;
    const bottom = top === 0 ? rings.length - 1 : 0;
    if (capTop) cap(top, true);
    if (capBottom) cap(bottom, false);
  }
  function centre(idx: number[]): V3 {
    const c: V3 = [0, 0, 0];
    for (const i of idx) for (let k = 0; k < 3; k++) c[k] += verts[i][k] / idx.length;
    return c;
  }

  const torso = TORSO.map(([y, rx, rz, k]) => ({ c: [0, y, 0] as V3, rx: rx * f(k), rz: rz * f(k) }));
  tube(torso, 22);
  for (const side of [1, -1]) {
    const hipK = f('hip');
    tube(LEG.map(([y, rx, rz, x, z, k]) => ({ c: [side * x * Math.sqrt(hipK), y, z] as V3, rx: rx * f(k), rz: rz * f(k) })), 14, false, true);
    const chestK = f('chest');
    tube(ARM.map(([y, x, rx, rz]) => ({ c: [side * (x + (chestK - 1) * 6), y, 0] as V3, rx, rz })), 10);
  }
  // head: an ellipsoid made of rings
  const head: Ring[] = [];
  for (let i = 0; i <= 10; i++) {
    const t = (Math.PI * i) / 10;
    const r = Math.max(0.05, Math.sin(t));
    head.push({ c: [0, 65.4 + 4.2 * Math.cos(t), 0.3], rx: 3.0 * r, rz: 3.5 * r });
  }
  tube(head, 14, false, false);

  const at = (y: number) => {
    const T = torso;
    if (y <= T[0].c[1]) return { rx: T[0].rx, rz: T[0].rz };
    for (let i = 0; i < T.length - 1; i++)
      if (y <= T[i + 1].c[1]) {
        const t = (y - T[i].c[1]) / (T[i + 1].c[1] - T[i].c[1]);
        return { rx: lerp(T[i].rx, T[i + 1].rx, t), rz: lerp(T[i].rz, T[i + 1].rz, t) };
      }
    return { rx: T[T.length - 1].rx, rz: T[T.length - 1].rz };
  };
  const legAt = (y: number, side: number) => {
    for (let i = 0; i < LEG.length - 1; i++) {
      const [y1, rx1, rz1, x1, z1, k1] = LEG[i];
      const [y2, rx2, rz2, x2, z2, k2] = LEG[i + 1];
      if (y <= y1 && y >= y2) {
        const t = (y1 - y) / (y1 - y2);
        return { x: side * lerp(x1, x2, t) * Math.sqrt(f('hip')), z: lerp(z1, z2, t), rx: lerp(rx1 * f(k1), rx2 * f(k2), t), rz: lerp(rz1 * f(k1), rz2 * f(k2), t) };
      }
    }
    return { x: side * 3.2, z: 0, rx: 1.4, rz: 1.5 };
  };
  const armAt = (y: number, side: number) => {
    for (let i = 0; i < ARM.length - 1; i++) {
      const [y1, x1, rx1] = ARM[i];
      const [y2, x2, rx2] = ARM[i + 1];
      if (y <= y1 && y >= y2) {
        const t = (y1 - y) / (y1 - y2);
        return { x: side * (lerp(x1, x2, t) + (f('chest') - 1) * 6), r: lerp(rx1, rx2, t) };
      }
    }
    return { x: side * 10.1, r: 1 };
  };

  // ---- guides
  const pad = 0.22;
  const ring = (cx: number, y: number, cz: number, rx: number, rz: number, n = 36) => {
    const pts: V3[] = [];
    const nrm: V3[] = [];
    for (let j = 0; j <= n; j++) {
      const a = (2 * Math.PI * j) / n + Math.PI / 2;
      pts.push([cx + (rx + pad) * Math.cos(a), y, cz + (rz + pad) * Math.sin(a)]);
      nrm.push(norm([rz * Math.cos(a), 0, rx * Math.sin(a)]));
    }
    return { pts, nrm, ring: true };
  };
  const torsoRing = (y: number, grow = 1) => {
    const { rx, rz } = at(y);
    return ring(0, y, 0, rx * grow, rz * grow);
  };
  // a line over the front or back of the torso at height y, between x = -w and +w
  const across = (y: number, w: number, back: boolean) => {
    const pts: V3[] = [];
    const nrm: V3[] = [];
    const { rx, rz } = at(y);
    for (let i = 0; i <= 24; i++) {
      const x = lerp(-w, w, i / 24);
      const q = Math.sqrt(Math.max(0.04, 1 - (x / (rx + 0.6)) ** 2));
      const z = (rz * q + pad) * (back ? -1 : 1);
      pts.push([x, y, z]);
      nrm.push(norm([x / rx, 0.2, back ? -q : q]));
    }
    return { pts, nrm, ring: false };
  };
  // a line down the front of the torso at x, from y1 down to y2
  const down = (x: number, y1: number, y2: number) => {
    const pts: V3[] = [];
    const nrm: V3[] = [];
    for (let i = 0; i <= 24; i++) {
      const y = lerp(y1, y2, i / 24);
      const { rx, rz } = at(Math.max(y, 34));
      const q = Math.sqrt(Math.max(0.04, 1 - (x / rx) ** 2));
      pts.push([x, y, rz * q + pad]);
      nrm.push(norm([x / rx, 0, q]));
    }
    return { pts, nrm, ring: false };
  };

  const L = -1; // the body's right side, on the viewer's left from the front
  const R = 1;
  const g: Record<string, Omit<Guide, 'key' | 'side'>> = {
    neck: torsoRing(59.6),
    chest: torsoRing(50),
    waist: torsoRing(41.5),
    hip: torsoRing(35.2),
    trouser_waist: torsoRing(39.3, 1.03),
    trouser_hip: torsoRing(33.6, 1.06),
    daman: (() => {
      const { rx, rz } = at(34);
      return ring(0, 26, 0.3, rx * 1.2 + 1, rz * 1.25 + 1);
    })(),
    shoulder: (() => {
      const w = 7.6 * f('chest') + 0.6;
      const pts: V3[] = [];
      const nrm: V3[] = [];
      for (let i = 0; i <= 24; i++) {
        const x = lerp(-w, w, i / 24);
        const u = Math.abs(x) / w;
        const y = 57.6 - 1.8 * u * u;
        const { rx, rz } = at(y);
        const q = Math.sqrt(Math.max(0.15, 1 - (x / (rx + 1)) ** 2));
        pts.push([x, y + 0.25, -(rz * q * 0.6 + pad)]);
        nrm.push(norm([x / w, 0.8, -0.6]));
      }
      return { pts, nrm, ring: false };
    })(),
    back_width: across(52, 6.4 * f('chest'), true),
    shirt_length: down(3.2 * f('chest'), 57.4, 27),
    neck_depth: down(0, 58.6, 54.4),
    sleeve_length: (() => {
      const pts: V3[] = [];
      const nrm: V3[] = [];
      for (let i = 0; i <= 24; i++) {
        const y = lerp(56.6, 34, i / 24);
        const a = armAt(y, L);
        pts.push([a.x - a.r - pad, y + (i === 0 ? 0.6 : 0), 0]);
        nrm.push([-1, 0, 0.15]);
      }
      return { pts, nrm, ring: false };
    })(),
    armhole: (() => {
      const pts: V3[] = [];
      const nrm: V3[] = [];
      const x = L * (7.3 * f('chest'));
      for (let j = 0; j <= 36; j++) {
        const a = (2 * Math.PI * j) / 36;
        pts.push([x - 0.35, 54.3 + 3.0 * Math.sin(a), 2.8 * Math.cos(a)]);
        nrm.push(norm([-0.7, Math.sin(a), Math.cos(a)]));
      }
      return { pts, nrm, ring: true };
    })(),
    cuff: (() => {
      const a = armAt(34.6, L);
      return ring(a.x, 34.6, 0, a.r + 0.25, a.r + 0.25, 24);
    })(),
    wrist: (() => {
      const a = armAt(34.2, R);
      return ring(a.x, 34.2, 0, a.r, a.r, 24);
    })(),
    thigh: (() => {
      const l = legAt(29, L);
      return ring(l.x, 29, l.z, l.rx, l.rz, 28);
    })(),
    knee: (() => {
      const l = legAt(19, L);
      return ring(l.x, 19, l.z, l.rx, l.rz, 28);
    })(),
    bottom: (() => {
      const l = legAt(3.4, L);
      return ring(l.x, 3.4, l.z, l.rx + 0.6, l.rz + 0.6, 24);
    })(),
    trouser_length: (() => {
      const pts: V3[] = [];
      const nrm: V3[] = [];
      for (let i = 0; i <= 28; i++) {
        const y = lerp(40, 0.8, i / 28);
        const x = y > 34 ? at(y).rx : -legAt(y, L).x + legAt(y, L).rx;
        pts.push([L * (x + pad), y, 0]);
        nrm.push([L, 0, 0.1]);
      }
      return { pts, nrm, ring: false };
    })(),
  };
  const SIDE: Record<string, 'r' | 'l'> = { sleeve_length: 'l', cuff: 'l', armhole: 'l', thigh: 'l', knee: 'l', bottom: 'l', trouser_length: 'l', shoulder: 'l', daman: 'l' };
  const guides: Guide[] = Object.entries(g).map(([key, v]) => ({ key, ...v, side: SIDE[key] ?? 'r' }));
  return { verts, faces, guides };
}

export interface Body3DProps {
  view: BodyView;
  fields: string[];
  values: Record<string, number>;
  unit: MeasureUnit;
  selected: string | null;
  warn: string[];
  onSelect: (key: string) => void;
  height?: number;
}

/** The turnable 3D body: drag to turn it, pinch or scroll to zoom, switch to "move" to slide it, tap a guide or label to edit. */
export function Body3D({ view, fields, values, unit, selected, warn, onSelect, height = 460 }: Body3DProps) {
  const th = useTheme();
  const [yaw, setYaw] = useState(VIEW_YAW[view]);
  const [pitch, setPitch] = useState(0.08);
  const [zoom, setZoom] = useState(1);
  const [center, setCenter] = useState({ x: 0, y: 0 });
  const [size, setSize] = useState({ w: 360, h: height });
  const [move, setMove] = useState(false);
  const [spin, setSpin] = useState(false);
  const box = useRef<ComponentRef<typeof View>>(null);
  const origin = useRef({ x: 0, y: 0 });
  const g0 = useRef({ yaw: 0, pitch: 0, center: { x: 0, y: 0 }, zoom: 1, dist: 0 });
  const live = useRef({ yaw, pitch, zoom, center });
  live.current = { yaw, pitch, zoom, center };
  const anim = useRef<number | null>(null);

  // turn smoothly to front, back or side when the view is picked
  useEffect(() => {
    const from = live.current.yaw;
    let to = VIEW_YAW[view];
    to = from + ((((to - from) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    const t0 = Date.now();
    setSpin(false);
    const tick = () => {
      const t = Math.min(1, (Date.now() - t0) / 380);
      const e = 1 - (1 - t) ** 3;
      setYaw(from + (to - from) * e);
      if (t < 1) anim.current = requestAnimationFrame(tick);
    };
    if (anim.current) cancelAnimationFrame(anim.current);
    anim.current = requestAnimationFrame(tick);
    return () => {
      if (anim.current) cancelAnimationFrame(anim.current);
    };
  }, [view]);

  useEffect(() => {
    if (!spin) return;
    const t = setInterval(() => setYaw((y) => y + 0.035), 33);
    return () => clearInterval(t);
  }, [spin]);

  // scroll wheel zooms on the web
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = box.current as unknown as HTMLElement | null;
    if (!el?.addEventListener) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setZoom((z) => clamp(z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), 0.8, 5));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const mesh = useMemo(() => build(values, unit), [values, unit]);

  const H = 76 / zoom;
  const W = (H * size.w) / Math.max(1, size.h);
  const ppu = size.h / H; // pixels per drawing unit
  const fs = 11.5 / ppu;
  const vb = `${center.x - W / 2} ${center.y - H / 2} ${W} ${H}`;

  const scene = useMemo(() => {
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const rot = (v: V3): V3 => {
      const x1 = v[0] * cy + v[2] * sy;
      const z1 = -v[0] * sy + v[2] * cy;
      const y0 = v[1] - MID;
      return [x1, y0 * cp - z1 * sp, y0 * sp + z1 * cp];
    };
    const rotN = (v: V3): V3 => {
      const x1 = v[0] * cy + v[2] * sy;
      const z1 = -v[0] * sy + v[2] * cy;
      return [x1, v[1] * cp - z1 * sp, v[1] * sp + z1 * cp];
    };
    const proj = (p: V3): [number, number] => {
      const k = D / (D - p[2]);
      return [p[0] * k, -p[1] * k];
    };
    const faces = (p: V3, n: V3) => -p[0] * n[0] - p[1] * n[1] + (D - p[2]) * n[2] > 0;
    const rv = mesh.verts.map(rot);
    const pv = rv.map(proj);
    const base = th.dark ? '#58808C' : '#C6D5D3';
    const light = norm([-0.35, 0.55, 0.78]);
    const drawn = mesh.faces
      .map((f) => {
        const c = rot(f.c);
        const n = rotN(f.n);
        if (!faces(c, n)) return null;
        const lam = Math.max(0, n[0] * light[0] + n[1] * light[1] + n[2] * light[2]);
        const rim = Math.pow(1 - Math.max(0, n[2]), 3) * 0.12;
        const b = 0.42 + 0.6 * lam + rim;
        const d = f.idx.map((i, j) => `${j ? 'L' : 'M'}${pv[i][0].toFixed(2)} ${pv[i][1].toFixed(2)}`).join('') + 'Z';
        return { d, z: c[2], fill: shade(base, b) };
      })
      .filter((x): x is { d: string; z: number; fill: string } => !!x)
      .sort((a, b) => a.z - b.z);
    const floor = Array.from({ length: 28 }, (_, i) => {
      const a = (2 * Math.PI * i) / 28;
      return proj(rot([9.5 * Math.cos(a), 0, 6 * Math.sin(a)]));
    });
    const guides = mesh.guides
      .filter((gd) => fields.includes(gd.key))
      .map((gd) => {
        const r = gd.pts.map(rot);
        const p = r.map(proj);
        const vis = r.map((q, i) => faces(q, rotN(gd.nrm[i])));
        return { ...gd, p, vis };
      });
    return { drawn, floor, guides };
  }, [mesh, yaw, pitch, fields, th.dark]);

  // labels: beside each guide, pushed apart so they never sit on top of each other
  const labels = useMemo(() => {
    const out = scene.guides.map((gd) => {
      const pool = gd.p.filter((_, i) => gd.vis[i]);
      const pts = pool.length ? pool : gd.p;
      const mx = pts.reduce((s, q) => s + q[0], 0) / pts.length;
      const side = gd.ring && Math.abs(mx) > 3.2 ? (mx < 0 ? 'l' : 'r') : !gd.ring && Math.abs(mx) > 5 ? (mx < 0 ? 'l' : 'r') : gd.side;
      const a = pts.reduce((best, q) => (side === 'r' ? (q[0] > best[0] ? q : best) : q[0] < best[0] ? q : best), pts[0]);
      const ay = gd.ring ? a[1] : pts.reduce((s, q) => s + q[1], 0) / pts.length;
      const v = values[gd.key];
      const has = v !== undefined && v > 0;
      const text = `${FIELD_BY_KEY[gd.key]?.label ?? gd.key} ${has ? showMeasure(v, unit) : '–'}`;
      const tw = text.length * fs * 0.56;
      return { key: gd.key, side, ax: a[0], ay, x: a[0] + (side === 'r' ? 1.4 : -1.4), y: ay + fs * 0.35, tw, text, has };
    });
    for (const side of ['l', 'r'] as const) {
      const col = out.filter((l) => l.side === side).sort((a, b) => a.y - b.y);
      for (let i = 1; i < col.length; i++) if (col[i].y - col[i - 1].y < fs + 3 / ppu) col[i].y = col[i - 1].y + fs + 3 / ppu;
    }
    // keep labels inside the frame
    const left = center.x - W / 2 + 0.6;
    const right = center.x + W / 2 - 0.6;
    for (const l of out) {
      if (l.side === 'r' && l.x + l.tw > right) l.x = Math.max(left, right - l.tw);
      if (l.side === 'l' && l.x - l.tw < left) l.x = Math.min(right, left + l.tw);
    }
    return out;
  }, [scene, values, unit, fs, ppu, center.x, W]);

  function hit(px: number, py: number) {
    const x = center.x - W / 2 + (px - (size.w - W * ppu) / 2) / ppu;
    const y = center.y - H / 2 + py / ppu;
    let best: { key: string; d: number } | null = null;
    for (const l of labels) {
      const x0 = l.side === 'r' ? l.x : l.x - l.tw;
      if (x >= x0 - 0.6 && x <= x0 + l.tw + 0.6 && y >= l.y - fs - 0.4 && y <= l.y + 0.8) return onSelect(l.key);
    }
    for (const gd of scene.guides)
      for (let i = 0; i < gd.p.length - 1; i++) {
        const d = segDist(x, y, gd.p[i][0], gd.p[i][1], gd.p[i + 1][0], gd.p[i + 1][1]) + (gd.vis[i] ? 0 : 2.5);
        if (!best || d < best.d) best = { key: gd.key, d };
      }
    if (best && best.d <= 22 / ppu) onSelect(best.key);
  }

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          setSpin(false);
          const s = live.current;
          g0.current = { yaw: s.yaw, pitch: s.pitch, center: s.center, zoom: s.zoom, dist: 0 };
          box.current?.measure((_x, _y, _w, _h, pageX, pageY) => (origin.current = { x: pageX, y: pageY }));
        },
        onPanResponderMove: (e, gs) => {
          const t = e.nativeEvent.touches;
          if (t && t.length >= 2) {
            const d = Math.hypot(t[0].pageX - t[1].pageX, t[0].pageY - t[1].pageY);
            if (!g0.current.dist) g0.current = { ...g0.current, dist: d, zoom: live.current.zoom };
            else setZoom(clamp((g0.current.zoom * d) / g0.current.dist, 0.8, 5));
            return;
          }
          if (move) {
            const k = 1 / (size.h / (76 / live.current.zoom));
            setCenter({ x: clamp(g0.current.center.x - gs.dx * k, -30, 30), y: clamp(g0.current.center.y - gs.dy * k, -36, 36) });
          } else {
            setYaw(g0.current.yaw + gs.dx * 0.011);
            setPitch(clamp(g0.current.pitch + gs.dy * 0.006, -0.55, 0.55));
          }
        },
        onPanResponderRelease: (e, gs) => {
          if (Math.abs(gs.dx) + Math.abs(gs.dy) > 6 || g0.current.dist) return;
          hit(e.nativeEvent.pageX - origin.current.x, e.nativeEvent.pageY - origin.current.y);
        },
      }),
    [move, size, labels, scene, center, W, H, ppu], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const sel = selected;
  return (
    <View style={{ borderRadius: 14, backgroundColor: th.input, overflow: 'hidden' }}>
      <View
        ref={box}
        {...pan.panHandlers}
        onLayout={(e) => {
          const { width, height: h } = e.nativeEvent.layout;
          setSize({ w: width, h });
          box.current?.measure((_x, _y, _w, _h, pageX, pageY) => (origin.current = { x: pageX, y: pageY }));
        }}
        style={[{ height }, Platform.OS === 'web' && ({ userSelect: 'none', cursor: move ? 'move' : 'grab', touchAction: 'none' } as object)]}>
        <Svg width="100%" height="100%" viewBox={vb} preserveAspectRatio="xMidYMid meet">
          <Path d={scene.floor.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(2)} ${q[1].toFixed(2)}`).join('') + 'Z'} fill={th.text} opacity={0.07} />
          <G>
            {scene.drawn.map((f, i) => (
              <Path key={i} d={f.d} fill={f.fill} stroke={f.fill} strokeWidth={0.08} strokeLinejoin="round" />
            ))}
          </G>
          {scene.guides.map((gd) => {
            const on = sel === gd.key;
            const has = values[gd.key] > 0;
            const color = on ? th.primary : warn.includes(gd.key) ? th.warn : has ? th.info : th.sub;
            const runs: { d: string; vis: boolean }[] = [];
            for (let i = 0; i < gd.p.length - 1; i++) {
              const vis = gd.vis[i] && gd.vis[i + 1];
              const seg = `M${gd.p[i][0].toFixed(2)} ${gd.p[i][1].toFixed(2)}L${gd.p[i + 1][0].toFixed(2)} ${gd.p[i + 1][1].toFixed(2)}`;
              const last = runs[runs.length - 1];
              if (last && last.vis === vis) last.d += seg;
              else runs.push({ d: seg, vis });
            }
            const w = (on ? 4 : 2.4) / ppu;
            const ends = gd.ring ? [] : [gd.p[0], gd.p[gd.p.length - 1]];
            return (
              <G key={gd.key}>
                {runs.map((r, i) => (
                  <Path
                    key={i}
                    d={r.d}
                    stroke={color}
                    strokeWidth={r.vis ? w : w * 0.7}
                    opacity={r.vis ? 1 : 0.35}
                    strokeDasharray={!r.vis || !has ? `${5 / ppu} ${4 / ppu}` : undefined}
                    strokeLinecap="round"
                    fill="none"
                  />
                ))}
                {ends.map((q, i) => (
                  <Circle key={i} cx={q[0]} cy={q[1]} r={(on ? 4.5 : 3) / ppu} fill={color} />
                ))}
              </G>
            );
          })}
          {labels.map((l) => {
            const on = sel === l.key;
            const color = on ? th.primary : warn.includes(l.key) ? th.warn : l.has ? th.info : th.sub;
            const x0 = l.side === 'r' ? l.x : l.x - l.tw;
            return (
              <G key={l.key}>
                {Math.abs(l.y - fs * 0.35 - l.ay) > 0.5 && <Path d={`M${l.ax} ${l.ay}L${l.x} ${l.y - fs * 0.35}`} stroke={color} strokeWidth={1 / ppu} opacity={0.6} />}
                <Rect x={x0 - 3 / ppu} y={l.y - fs - 1 / ppu} width={l.tw + 6 / ppu} height={fs + 6 / ppu} rx={4 / ppu} fill={th.card} opacity={on ? 0.96 : 0.82} stroke={on ? color : 'none'} strokeWidth={1 / ppu} />
                <SvgText x={l.x} y={l.y} fontFamily={FONT} fontSize={fs} fontWeight={on ? '700' : '600'} fill={color} textAnchor={l.side === 'r' ? 'start' : 'end'}>
                  {l.text}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      <Row gap={6} style={{ position: 'absolute', right: 8, top: 8, flexWrap: 'wrap', justifyContent: 'flex-end', maxWidth: 220 }}>
        <IconBtn icon="remove" label="Zoom out" onPress={() => setZoom((z) => clamp(z / 1.3, 0.8, 5))} />
        <IconBtn icon="add" label="Zoom in" onPress={() => setZoom((z) => clamp(z * 1.3, 0.8, 5))} />
        <IconBtn
          icon="scan-outline"
          label="Fit the whole body"
          onPress={() => {
            setZoom(1);
            setCenter({ x: 0, y: 0 });
            setPitch(0.08);
          }}
        />
      </Row>
      <Row gap={6} style={{ position: 'absolute', right: 8, bottom: 8 }}>
        <IconBtn icon="arrow-undo-outline" label="Turn left" onPress={() => setYaw((y) => y - Math.PI / 4)} />
        <IconBtn icon="arrow-redo-outline" label="Turn right" onPress={() => setYaw((y) => y + Math.PI / 4)} />
        <IconBtn icon={spin ? 'pause' : 'sync-outline'} label={spin ? 'Stop turning' : 'Keep turning'} onPress={() => setSpin((s) => !s)} />
        <IconBtn icon={move ? 'move' : 'hand-left-outline'} label={move ? 'Drag turns the body' : 'Drag moves the body'} onPress={() => setMove((m) => !m)} />
      </Row>
    </View>
  );
}

/** Distance from a point to a line segment. */
function segDist(px: number, py: number, x1: number, y1: number, x2: number, y2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const t = dx || dy ? clamp(((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy), 0, 1) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
