import { PermissionsAndroid, Platform } from 'react-native';
import { KbPrinter, type PairedPrinter } from '../../modules/kb-printer';
import { kotEscPos, toBase64 } from './escpos';
import type { Kot } from './shared';
import { local } from './storage';

/**
 * Where things print. On Android: paired Bluetooth printers by role. On the Windows desktop app:
 * installed Windows printers (silent printing). Saved on this device only.
 */
export interface BtPrinter {
  address: string;
  name: string;
  widthMm: 58 | 80;
}
/** A printer on the shop network (Wi-Fi or cable), reached at its address on port 9100. */
export interface NetPrinter {
  name: string;
  host: string;
  port: number;
  widthMm: 58 | 80;
  /** kitchen sections it prints (grill, drinks…); empty = every section */
  sections: string[];
}
export interface PrinterSettings {
  /** network kitchen printers, each for some sections */
  kitchenNet?: NetPrinter[];
  receipt?: BtPrinter & { autoPrint: boolean; openDrawer: boolean };
  kitchen?: BtPrinter & { autoPrint: boolean };
  label?: { address: string; name: string; language: 'tspl' | 'zpl' };
  /** Windows desktop: printer names */
  desktopReceipt?: string;
  desktopLabel?: string;
  desktopDocument?: string;
}

const KEY = 'kaarobarly.printers';
let cache: PrinterSettings | null = null;

export async function getPrinters(): Promise<PrinterSettings> {
  if (cache) return cache;
  cache = (await local.get<PrinterSettings>(KEY)) ?? {};
  return cache;
}
export async function savePrinters(s: PrinterSettings) {
  cache = s;
  await local.set(KEY, s);
}

export const bluetoothAvailable = () => Platform.OS === 'android' && !!KbPrinter && KbPrinter.isAvailable();

/** Android 12+ asks for "Nearby devices" before paired devices can be listed or used. */
export async function askBluetooth(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  if (Platform.Version < 31) return true;
  const r = await PermissionsAndroid.request('android.permission.BLUETOOTH_CONNECT' as any);
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

export async function pairedPrinters(): Promise<PairedPrinter[]> {
  if (!KbPrinter) throw new Error('Bluetooth printing needs the Android app.');
  if (!(await askBluetooth())) throw new Error('Allow "Nearby devices" for Tijar to use Bluetooth printers.');
  const list = await KbPrinter.bondedDevices();
  // printers first (imaging class), then the rest
  return list.sort((a, b) => Number(b.major === 0x600) - Number(a.major === 0x600) || a.name.localeCompare(b.name));
}

export async function sendBytes(address: string, bytes: Uint8Array) {
  if (!KbPrinter) throw new Error('Bluetooth printing needs the Android app.');
  if (!(await askBluetooth())) throw new Error('Allow "Nearby devices" for Tijar to use Bluetooth printers.');
  await KbPrinter.write(address, toBase64(bytes));
}

// ================================================================ network printers

export const netPrintAvailable = () => (Platform.OS === 'android' && !!KbPrinter?.writeTcp) || !!desktop?.netPrint;

/** Raw bytes to a network printer: from the Android app or the Windows app (a browser cannot). */
export async function sendTcp(host: string, port: number, bytes: Uint8Array) {
  if (Platform.OS === 'android' && KbPrinter?.writeTcp) return void (await KbPrinter.writeTcp(host, port || 9100, toBase64(bytes)));
  if (desktop?.netPrint) return void (await desktop.netPrint(host, port || 9100, toBase64(bytes)));
  throw new Error('Network printers work from the Android app or the Tijar Windows app.');
}

/**
 * Print kitchen tickets: each goes to the network printer for its section (or the one for every
 * section), and anything left to the Bluetooth kitchen printer. Returns how many printed.
 */
export async function printKots(kots: Kot[], s?: PrinterSettings): Promise<number> {
  const p = s ?? (await getPrinters());
  const nets = netPrintAvailable() ? (p.kitchenNet ?? []) : [];
  const sec = (k: Kot) => (k.section || '').trim().toLowerCase();
  const forNet = new Map<NetPrinter, Kot[]>();
  const rest: Kot[] = [];
  for (const k of kots) {
    const n = nets.find((x) => x.sections.some((y) => y.trim().toLowerCase() === sec(k))) ?? nets.find((x) => !x.sections.length);
    if (n) forNet.set(n, [...(forNet.get(n) ?? []), k]);
    else rest.push(k);
  }
  const errors: string[] = [];
  let done = 0;
  for (const [n, list] of forNet) {
    try {
      await sendTcp(n.host, n.port, kotEscPos(list, n.widthMm));
      done += list.length;
    } catch (e: any) {
      errors.push(`${n.name}: ${e.message}`);
    }
  }
  if (rest.length && p.kitchen?.autoPrint) {
    try {
      await sendBytes(p.kitchen.address, kotEscPos(rest, p.kitchen.widthMm));
      done += rest.length;
    } catch (e: any) {
      errors.push(`${p.kitchen.name}: ${e.message}`);
    }
  }
  if (errors.length) throw new Error(errors.join(' · '));
  return done;
}

/** Is any kitchen printer set to print tickets by itself? */
export const kitchenAuto = (p: PrinterSettings) => !!p.kitchen?.autoPrint || (netPrintAvailable() && !!p.kitchenNet?.length);

// ================================================================ Windows desktop bridge

interface DesktopBridge {
  printers(): Promise<{ name: string; isDefault: boolean }[]>;
  print(html: string, opts: { printer?: string; widthMicrons?: number; heightMicrons?: number; silent?: boolean }): Promise<boolean>;
  openDrawer?(printer: string): Promise<boolean>;
  netPrint?(host: string, port: number, base64: string): Promise<boolean>;
  openCustomerDisplay?(): Promise<boolean>;
}
export const desktop: DesktopBridge | null = (Platform.OS === 'web' && (globalThis as any).kaarobarlyDesktop) || null;
