import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useTheme } from '@/lib/app-context';

export type TableShape = 'square' | 'round' | 'long';
export interface FloorTable {
  name: string;
  area: string;
  seats: number;
  x?: number;
  y?: number;
  shape?: TableShape;
}

export const FLOOR_COLS = 8;
const MIN_ROWS = 5;
const span = (t: FloorTable) => (t.shape === 'long' ? 2 : 1);

/** Give tables that have no place yet the first free spots, row by row; placed tables stay put. */
export function autoPlace<T extends FloorTable>(list: T[]): T[] {
  const taken = new Set<string>();
  const mark = (t: FloorTable) => {
    for (let i = 0; i < span(t); i++) taken.add(`${t.x! + i}:${t.y}`);
  };
  const placed = list.filter((t) => (t.x ?? -1) >= 0 && (t.y ?? -1) >= 0 && t.x! + span(t) <= FLOOR_COLS);
  placed.forEach(mark);
  return list.map((t) => {
    if (placed.includes(t)) return t;
    for (let y = 0; y < 40; y++)
      for (let x = 0; x + span(t) <= FLOOR_COLS; x++) {
        let free = true;
        for (let i = 0; i < span(t); i++) if (taken.has(`${x + i}:${y}`)) free = false;
        if (free) {
          const out = { ...t, x, y };
          mark(out);
          return out;
        }
      }
    return t;
  });
}

/** Can `t` sit at (x, y) without covering another table? */
export function fits(list: FloorTable[], t: FloorTable, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x + span(t) > FLOOR_COLS) return false;
  return !list.some((o) => o.name !== t.name && o.y === y && (o.x ?? -1) < x + span(t) && x < (o.x ?? -1) + span(o));
}

/**
 * The floor drawn to scale on a grid of FLOOR_COLS columns. In arrange mode empty cells are
 * tappable: tap a table, then the spot it should move to.
 */
export function FloorPlan<T extends FloorTable>({
  tables,
  renderTable,
  arranging,
  selected,
  onSelect,
  onCell,
}: {
  tables: T[];
  renderTable: (t: T, size: { round: boolean }) => ReactNode;
  arranging?: boolean;
  selected?: string;
  onSelect?: (t: T) => void;
  onCell?: (x: number, y: number) => void;
}) {
  const th = useTheme();
  const rows = Math.max(MIN_ROWS, ...tables.map((t) => (t.y ?? 0) + 1 + (arranging ? 1 : 0)));
  const cell = { w: 100 / FLOOR_COLS, h: 100 / rows };
  const cells: { x: number; y: number }[] = [];
  if (arranging) for (let y = 0; y < rows; y++) for (let x = 0; x < FLOOR_COLS; x++) cells.push({ x, y });
  return (
    <View style={{ width: '100%', aspectRatio: FLOOR_COLS / rows, position: 'relative', borderRadius: 18, backgroundColor: th.bg, borderWidth: 1, borderColor: th.border }}>
      {cells.map((c) => (
        <Pressable
          key={`${c.x}:${c.y}`}
          accessibilityLabel={`Spot ${c.x + 1}, row ${c.y + 1}`}
          onPress={() => onCell?.(c.x, c.y)}
          style={{ position: 'absolute', left: `${c.x * cell.w}%`, top: `${c.y * cell.h}%`, width: `${cell.w}%`, height: `${cell.h}%`, padding: 3 } as any}>
          <View style={{ flex: 1, borderRadius: 8, borderWidth: 1, borderStyle: 'dashed', borderColor: th.border }} />
        </Pressable>
      ))}
      {tables.map((t) => {
        const round = t.shape === 'round';
        const isSel = arranging && selected === t.name;
        return (
          <View
            key={t.name}
            style={{ position: 'absolute', left: `${(t.x ?? 0) * cell.w}%`, top: `${(t.y ?? 0) * cell.h}%`, width: `${cell.w * span(t)}%`, height: `${cell.h}%`, padding: 4 } as any}>
            {arranging ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Table ${t.name}${isSel ? ', chosen' : ''}`}
                onPress={() => onSelect?.(t)}
                style={{ flex: 1, borderRadius: round ? 999 : 12, alignItems: 'center', justifyContent: 'center', backgroundColor: isSel ? th.primary : th.card, borderWidth: 2, borderColor: isSel ? th.primary : th.border }}>
                {renderTable(t, { round })}
              </Pressable>
            ) : (
              renderTable(t, { round })
            )}
          </View>
        );
      })}
    </View>
  );
}
