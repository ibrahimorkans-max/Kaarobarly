import { Platform } from 'react-native';
import { api } from './api';
import { desktop } from './printer';
import type { CustomerDisplay } from './shared';

/**
 * The screen the customer sees: a second window on the same computer (instant, no network), or
 * another device signed in to the shop (through the server, about once a second).
 */
const CHANNEL = 'tijar-customer-display';
const channel: BroadcastChannel | null = Platform.OS === 'web' && typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL) : null;

export type DisplayUpdate = Omit<CustomerDisplay, 'counterId' | 'cashier' | 'at'>;

let timer: ReturnType<typeof setTimeout> | null = null;
let pending: DisplayUpdate | null = null;
let lastSent = '';

/** Show this on the customer display. Same-computer windows update at once; the server copy at most every second. */
export function publishDisplay(d: DisplayUpdate) {
  channel?.postMessage({ ...d, at: new Date().toISOString() });
  pending = d;
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const body = pending;
    pending = null;
    const key = JSON.stringify(body);
    if (!body || key === lastSent) return;
    lastSent = key;
    void api('/pos/display', { method: 'PUT', body }).catch(() => undefined);
  }, 1000);
}

/** Listen for same-computer updates. */
export function onLocalDisplay(fn: (d: DisplayUpdate & { at: string }) => void): () => void {
  if (!channel) return () => undefined;
  const h = (e: MessageEvent) => fn(e.data);
  channel.addEventListener('message', h);
  return () => channel.removeEventListener('message', h);
}

/** Open the customer display: full screen on the second monitor (Windows app) or a new browser window. */
export function openCustomerDisplay(): boolean {
  if (desktop?.openCustomerDisplay) {
    void desktop.openCustomerDisplay();
    return true;
  }
  if (Platform.OS === 'web') {
    const base = (globalThis as any).location?.pathname?.replace(/\/pos.*$|\/\(tabs\).*$/, '') ?? '';
    (globalThis as any).open?.(`${base.replace(/\/$/, '')}/pos/display`, 'tijar-customer-display', 'popup,width=900,height=600');
    return true;
  }
  return false;
}
