import { Platform } from 'react-native';

/**
 * USB / serial shop scales on the web counter and the Windows app (Web Serial). Most scales send
 * lines like "ST,GS,+  1.250kg" or "   0.845 kg" continuously or when asked with "W" / ENQ.
 * The weight is returned in thousandths of a kilogram (grams), matching item quantities.
 */
type Port = { open(o: { baudRate: number }): Promise<void>; close(): Promise<void>; readable: ReadableStream<Uint8Array> | null; writable: WritableStream<Uint8Array> | null };
const serial = (): { requestPort(): Promise<Port>; getPorts(): Promise<Port[]> } | null => (Platform.OS === 'web' && (globalThis as any).navigator?.serial) || null;

export const scaleSupported = () => !!serial();

let port: Port | null = null;
let baud = 9600;

/** Pull the weight out of one line the scale sent; null if it has none. Grams for "g", else kilograms. */
export function parseWeight(line: string): number | null {
  const m = line.replace(',', '.').match(/([-+]?\s*\d+(?:\.\d+)?)\s*(kg|g|lb)?/i);
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, ''));
  if (!Number.isFinite(n)) return null;
  const unit = (m[2] ?? 'kg').toLowerCase();
  const kg = unit === 'g' ? n / 1000 : unit === 'lb' ? n * 0.45359237 : n;
  return Math.max(0, Math.round(kg * 1000));
}

/** Pick the scale (the browser asks which port the first time) and open it. */
export async function connectScale(baudRate = 9600): Promise<void> {
  const s = serial();
  if (!s) throw new Error('Scales connect to the web counter in Chrome or Edge, or to the Tijar Windows app.');
  baud = baudRate;
  const known = await s.getPorts();
  port = known[0] ?? (await s.requestPort());
  await port.open({ baudRate });
}

export const scaleConnected = () => !!port;

export async function disconnectScale() {
  try {
    await port?.close();
  } catch {}
  port = null;
}

/** Ask the scale for a weight and read until a steady reading arrives (or time runs out). */
export async function readWeight(timeoutMs = 3000): Promise<number> {
  if (!port) await connectScale(baud);
  const p = port!;
  // many scales answer to "W" or ENQ; the rest stream readings anyway
  try {
    const w = p.writable?.getWriter();
    if (w) {
      await w.write(new TextEncoder().encode('W\r\n'));
      w.releaseLock();
    }
  } catch {}
  const reader = p.readable!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let lastLine = '';
  const timer = setTimeout(() => void reader.cancel().catch(() => undefined), timeoutMs);
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const parts = buf.split(/[\r\n\x02\x03]+/);
      buf = parts.pop() ?? '';
      for (const line of parts) {
        if (!line.trim()) continue;
        lastLine = line;
        // "US" = unstable on many scales: wait for the next reading
        if (/\bUS\b|unstable|motion/i.test(line)) continue;
        const g = parseWeight(line);
        if (g !== null) return g;
      }
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  const g = parseWeight(lastLine || buf);
  if (g === null) throw new Error('No reading from the scale. Put the item on it and try again.');
  return g;
}
