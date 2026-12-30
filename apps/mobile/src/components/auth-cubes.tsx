import { useId } from 'react';
import Svg, { Circle, Defs, G, LinearGradient, Path, RadialGradient, Stop } from 'react-native-svg';

/** [top, left side, right side], each from light to dark */
const MATERIALS = {
  white: [['#FFFFFF', '#E9F7F2'], ['#DDEFE9', '#BFDCD3'], ['#C6E0D8', '#9FC6BB']],
  mint: [['#A8F2DF', '#5FE0C0'], ['#3FD0AD', '#22B490'], ['#22B08C', '#138A6D']],
  emerald: [['#36C9A5', '#19B892'], ['#12947A', '#0B6F59'], ['#0C7560', '#084C41']],
  navy: [['#3B6C86', '#25506A'], ['#1D4259', '#123042'], ['#143449', '#0A1F2D']],
  gold: [['#FFE7A6', '#F6CB62'], ['#E9B649', '#CF972B'], ['#CE962C', '#A97418']],
} as const;
type Material = keyof typeof MATERIALS;
type Cell = Material | 'glass' | 'ball' | null;

/** What sits at each place of the 3 × 3 × 3 block: PLAN[height][row][column]. */
const PLAN: Cell[][][] = [
  [['navy', 'emerald', 'white'], ['white', 'navy', 'glass'], ['mint', 'white', 'emerald']],
  [['mint', 'white', 'ball'], ['navy', 'emerald', 'white'], ['white', 'glass', 'mint']],
  [['white', 'glass', 'mint'], ['ball', 'white', 'navy'], ['emerald', 'gold', 'white']],
];

const S = 46;
const COS = Math.cos(Math.PI / 6);
const at = (x: number, y: number, z: number): [number, number] => [150 + (x - y) * S * COS, 160 + ((x + y) / 2 - z) * S];
const path = (...p: [number, number][]) => `M${p.map((q) => q.map((n) => n.toFixed(1)).join(' ')).join(' L')} Z`;

/** The picture of the sign-in pages: a block of shiny cubes and balls in Tijar colours. */
export function AuthCubes({ size = 240 }: { size?: number }) {
  // gradient ids must be unique: several pages can be mounted at once
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const cells: { x: number; y: number; z: number; cell: Exclude<Cell, null> }[] = [];
  PLAN.forEach((layer, z) => layer.forEach((row, y) => row.forEach((cell, x) => cell && cells.push({ x, y, z, cell }))));
  // the furthest first, so nearer ones cover them
  cells.sort((a, b) => a.x + a.y + a.z - (b.x + b.y + b.z));
  const g = 0.06; // the gap around each piece
  return (
    <Svg width={size} height={size} viewBox="0 0 300 300">
      <Defs>
        {Object.entries(MATERIALS).flatMap(([name, faces]) =>
          faces.map(([a, b], i) => (
            <LinearGradient key={name + i} id={`${id}${name}${i}`} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor={a} />
              <Stop offset="1" stopColor={b} />
            </LinearGradient>
          )),
        )}
        <LinearGradient id={`${id}glass`} x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#E9FFF8" stopOpacity="0.85" />
          <Stop offset="0.5" stopColor="#7FE8CF" stopOpacity="0.45" />
          <Stop offset="1" stopColor="#2BD8B0" stopOpacity="0.6" />
        </LinearGradient>
        <RadialGradient id={`${id}ball`} cx="0.35" cy="0.3" r="0.75">
          <Stop offset="0" stopColor="#FFFFFF" />
          <Stop offset="0.45" stopColor="#E3F5EF" />
          <Stop offset="1" stopColor="#7FB9AA" />
        </RadialGradient>
      </Defs>
      <G transform="rotate(-9 150 150)">
        {cells.map(({ x, y, z, cell }) => {
          const key = `${x}${y}${z}`;
          if (cell === 'ball') {
            const [cx, cy] = at(x + 0.5, y + 0.5, z + 0.5);
            return <Circle key={key} cx={cx} cy={cy} r={S * 0.56} fill={`url(#${id}ball)`} />;
          }
          const [x0, x1, y0, y1, z0, z1] = [x + g, x + 1 - g, y + g, y + 1 - g, z + g, z + 1 - g];
          const fill = (i: number) => `url(#${id}${cell === 'glass' ? 'glass' : cell + i})`;
          const top = path(at(x0, y0, z1), at(x1, y0, z1), at(x1, y1, z1), at(x0, y1, z1));
          const left = path(at(x0, y1, z1), at(x1, y1, z1), at(x1, y1, z0), at(x0, y1, z0));
          const right = path(at(x1, y0, z1), at(x1, y1, z1), at(x1, y1, z0), at(x1, y0, z0));
          const edge = cell === 'glass' ? '#D9FFF4' : undefined;
          return (
            <G key={key}>
              {[left, right, top].map((d, i) => (
                <Path key={i} d={d} fill={fill([1, 2, 0][i])} stroke={edge ?? fill([1, 2, 0][i])} strokeWidth={edge ? 1 : 3.5} strokeLinejoin="round" />
              ))}
              {/* the light along the nearest edges */}
              <Path d={`M${at(x0, y1, z1).join(' ')} L${at(x1, y1, z1).join(' ')} L${at(x1, y0, z1).join(' ')}`} stroke="#FFFFFF" strokeOpacity={0.55} strokeWidth={1.4} fill="none" strokeLinejoin="round" strokeLinecap="round" />
            </G>
          );
        })}
      </G>
    </Svg>
  );
}
