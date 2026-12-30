import { useEffect, useState } from 'react';
import type { Client } from '@/lib/shared';
import { Btn, Field, Sheet, Txt } from '@/components/ui';
import { api } from '@/lib/api';
import { useToast } from '@/lib/app-context';

/**
 * Quick "new customer" form used by the pickers that can add a customer on the spot.
 * Open it with the text typed in the picker's search box (may be empty); the name is asked for here,
 * so tapping "Add customer" without typing first no longer fails.
 */
export function NewClientSheet({ name, phone = '', title = 'New customer', onClose, onSaved }: { name: string | null; phone?: string; title?: string; onClose: () => void; onSaved: (c: Client) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', phone: '', city: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (name !== null) setF({ name: /^[+\d][\d\s-]{5,}$/.test(name) ? '' : name, phone: /^[+\d][\d\s-]{5,}$/.test(name) ? name : phone, city: '' });
  }, [name, phone]);

  async function save() {
    if (!f.name.trim()) return toast('Enter the customer name', 'error');
    setBusy(true);
    try {
      const phone = f.phone.trim();
      const c = await api<Client>('/clients', { body: { name: f.name.trim(), phone, whatsapp: phone, city: f.city.trim() } });
      toast('Customer added');
      onSaved(c);
      onClose();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={name !== null} title={title} onClose={onClose}>
      <Field label="Customer name" value={f.name} onChangeText={(v) => setF((s) => ({ ...s, name: v }))} autoFocus />
      <Field label="Phone / WhatsApp (optional)" value={f.phone} onChangeText={(v) => setF((s) => ({ ...s, phone: v }))} keyboardType="phone-pad" />
      <Field label="City (optional)" value={f.city} onChangeText={(v) => setF((s) => ({ ...s, city: v }))} />
      <Txt v="small">You can add the remaining details later from the customer's profile.</Txt>
      <Btn icon="person-add-outline" title="Save customer" onPress={save} loading={busy} />
    </Sheet>
  );
}
