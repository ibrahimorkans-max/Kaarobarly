import * as Clipboard from 'expo-clipboard';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, View } from 'react-native';
import { GarmentPreview } from '@/components/garment-preview';
import { useWide } from '@/components/responsive';
import { Badge, Btn, Card, Chips, Empty, Loader, Notice, Row, Screen, Section, Select, Sheet, Txt, confirm, fd } from '@/components/ui';
import { TijarSpinner } from '@/components/tijar-loader';
import { NewClientSheet } from '@/components/new-client-sheet';
import { api, useApi } from '@/lib/api';
import { useTheme, useToast } from '@/lib/app-context';
import { pickImage } from '@/lib/image';
import {
  BACKGROUNDS,
  BODY_TYPES,
  DEFAULT_MODEL,
  POSES,
  SKIN_TONES,
  TAILOR_MESSAGES,
  describeDesign,
  fillTailorMessage,
  type AiPreview,
  type BusinessProfile,
  type Client,
  type Design,
  type ModelOptions,
  type TailorSettings,
} from '@/lib/shared';
import { lookUrl, sendWhatsApp } from '@/lib/tailor';

interface Status {
  available: boolean;
  setUp: boolean;
  allowance: number;
  used: number;
  message: string;
}
interface Photo {
  id: string;
  clientId: string;
  image: string;
  consentAt: string;
  consentBy: string;
  createdAt: string;
}

/** A picture is fetched only when it is shown (they are large and never synced to phones). */
function PreviewImage({ id, size, onLoaded }: { id: string; size: number; onLoaded?: (uri: string) => void }) {
  const th = useTheme();
  const [uri, setUri] = useState('');
  useEffect(() => {
    let live = true;
    api<{ image: string }>(`/tailor/previews/${id}`)
      .then((r) => {
        if (!live) return;
        setUri(r.image);
        onLoaded?.(r.image);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return uri ? (
    <Image source={{ uri }} style={{ width: size, height: size * 1.5, borderRadius: 10, backgroundColor: th.input }} resizeMode="cover" />
  ) : (
    <View style={{ width: size, height: size * 1.5, borderRadius: 10, backgroundColor: th.input, alignItems: 'center', justifyContent: 'center' }}>
      <TijarSpinner size={22} color={th.primary} />
    </View>
  );
}

/**
 * AI Fashion Studio: shows a design on a model, or on the customer's own photo when they agree.
 * Pictures come from a real image AI through the server. When none is set up the screen says so.
 */
export default function StudioScreen() {
  const th = useTheme();
  const toast = useToast();
  const wide = useWide();
  const params = useLocalSearchParams<{ designId?: string; orderId?: string; clientId?: string }>();
  const status = useApi<Status>('/tailor/ai/status');
  const designs = useApi<Design[]>('/tailor/designs');
  const settings = useApi<TailorSettings>('/tailor/settings');
  const clients = useApi<Client[]>('/clients?limit=500');
  const biz = useApi<BusinessProfile[]>('/businesses');
  const custom = settings.data?.garments ?? [];
  const [mode, setMode] = useState<'model' | 'tryon'>('model');
  const [designId, setDesignId] = useState(params.designId ?? '');
  const [clientId, setClientId] = useState(params.clientId ?? '');
  const [m, setM] = useState<ModelOptions>(DEFAULT_MODEL);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoId, setPhotoId] = useState('');
  const [newClient, setNewClient] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ image: string; consent: boolean } | null>(null);
  const [open, setOpen] = useState<AiPreview | null>(null);
  const gallery = useApi<AiPreview[]>(`/tailor/previews?${params.orderId ? `orderId=${params.orderId}` : designId ? `designId=${designId}` : ''}`);
  const photos = useApi<Photo[]>(mode === 'tryon' && clientId ? `/tailor/photos?clientId=${clientId}` : null);
  const design = (designs.data ?? []).find((d) => d.id === designId);
  const client = (clients.data ?? []).find((c) => c.id === clientId);
  const st = status.data;
  const setOpt = (k: keyof ModelOptions, v: string) => setM((x) => ({ ...x, [k]: v }));

  async function generate() {
    if (!design) return toast('Choose a design first', 'error');
    if (mode === 'tryon' && !photoId) return toast("Choose the customer's photo", 'error');
    setBusy(true);
    try {
      const body = { designId: design.id, orderId: params.orderId || null, clientId: clientId || null, model: m, reference, ...(mode === 'tryon' ? { photoId } : {}) };
      const p = await api<AiPreview>(mode === 'tryon' ? '/tailor/ai/tryon' : '/tailor/ai/model', { body });
      gallery.reload();
      status.reload();
      setOpen(p);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function savePhoto() {
    if (!adding || !clientId) return;
    if (!adding.consent) return toast('Tick the consent box first', 'error');
    try {
      const p = await api<Photo>('/tailor/photos', { body: { clientId, image: adding.image, consent: true } });
      setAdding(null);
      photos.reload();
      setPhotoId(p.id);
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  async function deletePhoto(p: Photo) {
    if (!(await confirm('Delete photo', "Delete this photo? The customer's try-on pictures are deleted with it once no photo is left.", 'Delete'))) return;
    try {
      await api(`/tailor/photos/${p.id}`, { method: 'DELETE' });
      if (photoId === p.id) setPhotoId('');
      photos.reload();
      gallery.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  async function deletePreview(p: AiPreview) {
    if (!(await confirm('Delete picture', 'Delete this AI picture?', 'Delete'))) return;
    try {
      await api(`/tailor/previews/${p.id}`, { method: 'DELETE' });
      setOpen(null);
      gallery.reload();
    } catch (e: any) {
      toast(e.message, 'error');
    }
  }
  function shareForApproval(p: AiPreview) {
    const c = (clients.data ?? []).find((x) => x.id === p.clientId);
    const text = fillTailorMessage(TAILOR_MESSAGES.approval, { name: c?.name ?? p.clientName ?? '', link: lookUrl(p.token), shop: biz.data?.[0]?.tradingName || biz.data?.[0]?.legalName || '' });
    sendWhatsApp(c?.whatsapp || c?.phone || '', text);
  }

  const chooser = (label: string, k: keyof ModelOptions, values: readonly string[]) => (
    <View style={{ gap: 4 }}>
      <Txt v="label">{label}</Txt>
      <Chips value={String(m[k])} onChange={(v) => setOpt(k, v)} options={values.map((v) => ({ value: v, label: v }))} />
    </View>
  );

  return (
    <Screen onRefresh={() => (status.reload(), gallery.reload())}>
      <Stack.Screen options={{ title: 'AI Fashion Studio' }} />
      <Loader loading={!st && status.loading} error={st ? '' : status.error} onRetry={status.reload}>
        {st && !st.setUp && <Notice kind="warn">{st.message}</Notice>}
        {st?.setUp && !st.available && <Notice kind="warn">AI is not included in your plan. Upgrade in Plan to make AI previews.</Notice>}
        {st?.available && <Txt v="small">{`AI pictures this month: ${st.used} of ${st.allowance}. Each picture takes up to a minute.`}</Txt>}

        <Chips value={mode} onChange={setMode} options={[{ value: 'model', label: 'On a model' }, { value: 'tryon', label: "On the customer's photo" }]} />
        <Select<Design> label="Design" placeholder="Choose a design" value={design?.name ?? ''} items={designs.data ?? []} getKey={(d) => d.id} getLabel={(d) => d.name} getSub={(d) => d.category} onSelect={(d) => setDesignId(d.id)} />
        {design && (
          <Card style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <GarmentPreview config={design.config} custom={custom} size={70} />
            <Txt v="small" style={{ flex: 1 }}>
              {describeDesign(design.config, custom)}
            </Txt>
          </Card>
        )}

        {mode === 'model' ? (
          <>
            {chooser('Model', 'gender', ['male', 'female'])}
            {chooser('Age', 'age', ['adult', 'child'])}
            {chooser('Skin tone', 'skin', SKIN_TONES)}
            {chooser('Body type', 'body', BODY_TYPES)}
            {chooser('Pose', 'pose', POSES)}
            {chooser('Background', 'background', BACKGROUNDS)}
          </>
        ) : (
          <>
            <Notice>
              Privacy: a customer's photo is used only with their permission, only to make their try-on picture, and it can be deleted at any time. Deleting the last photo also deletes their try-on pictures.
            </Notice>
            <Select<Client> label="Customer" placeholder="Choose the customer" value={client?.name ?? ''} items={clients.data ?? []} getKey={(c) => c.id} getLabel={(c) => c.name} getSub={(c) => c.phone} onSelect={(c) => (setClientId(c.id), setPhotoId(''))} onAdd={(typed) => setNewClient(typed)} addLabel="Add customer" />
            {!!clientId && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {(photos.data ?? []).map((p) => (
                  <Pressable key={p.id} onPress={() => setPhotoId(p.id)} onLongPress={() => deletePhoto(p)} accessibilityRole="button" accessibilityLabel="Customer photo; long-press to delete" accessibilityState={{ selected: p.id === photoId }}>
                    <Image source={{ uri: p.image }} style={{ width: 84, height: 112, borderRadius: 10, borderWidth: p.id === photoId ? 3 : 0, borderColor: th.primary }} />
                  </Pressable>
                ))}
                <Btn
                  small
                  kind="secondary"
                  icon="person-add-outline"
                  title="Add photo"
                  onPress={async () => {
                    try {
                      const img = await pickImage();
                      if (img) setAdding({ image: img, consent: false });
                    } catch (e: any) {
                      toast(e.message, 'error');
                    }
                  }}
                />
              </View>
            )}
            {(photos.data ?? []).length > 0 && <Txt v="small">Tap a photo to use it; long-press to delete it.</Txt>}
          </>
        )}

        <Row gap={8} style={{ alignItems: 'center' }}>
          {!!reference && <Image source={{ uri: reference }} style={{ width: 48, height: 48, borderRadius: 8 }} />}
          <Btn
            small
            kind="secondary"
            icon="image-outline"
            title={reference ? 'Change fabric photo' : 'Add a fabric photo (optional)'}
            onPress={async () => {
              try {
                const img = await pickImage();
                if (img) setReference(img);
              } catch (e: any) {
                toast(e.message, 'error');
              }
            }}
          />
          {!!reference && <Btn small kind="ghost" title="Remove" onPress={() => setReference('')} />}
        </Row>
        <Btn icon="sparkles-outline" title={busy ? 'Making the picture…' : 'Make AI picture'} loading={busy} disabled={!st?.available || !design} onPress={generate} />
        <Txt v="small">AI pictures are previews of the style. The real garment follows the measurements, fabric and the tailor's work.</Txt>
      </Loader>

      <Section title="Gallery">
        {(gallery.data ?? []).length === 0 ? (
          <Empty icon="images-outline" title="No AI pictures yet" hint="Pictures you make are kept here to share with customers." />
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {gallery.data!.map((p) => (
              <Pressable key={p.id} onPress={() => setOpen(p)} accessibilityRole="button" accessibilityLabel="Open picture" style={{ gap: 4, alignItems: 'center' }}>
                <PreviewImage id={p.id} size={wide ? 150 : 104} />
                <Badge status={p.approval === 'approved' ? 'paid' : p.approval === 'changes' ? 'overdue' : 'pending'} label={p.approval === 'approved' ? 'Approved' : p.approval === 'changes' ? 'Changes asked' : p.kind === 'tryon' ? 'Try-on' : 'Preview'} />
              </Pressable>
            ))}
          </View>
        )}
      </Section>

      <Sheet visible={!!open} title={open?.kind === 'tryon' ? 'Try-on picture' : 'AI picture'} onClose={() => setOpen(null)}>
        {open && (
          <>
            <View style={{ alignItems: 'center' }}>
              <PreviewImage id={open.id} size={wide ? 300 : 220} />
            </View>
            <Txt v="small">{`${open.clientName ? `${open.clientName} · ` : ''}${fd(open.createdAt.slice(0, 10))}`}</Txt>
            {open.approval !== 'pending' && <Notice kind={open.approval === 'approved' ? 'success' : 'warn'}>{open.approval === 'approved' ? `Approved by the customer${open.approvalNote ? `: ${open.approvalNote}` : ''}` : `Customer asked for changes${open.approvalNote ? `: ${open.approvalNote}` : ''}`}</Notice>}
            <Btn icon="logo-whatsapp" title="Send to customer for approval" onPress={() => shareForApproval(open)} />
            <Row gap={8}>
              <Btn style={{ flex: 1 }} small kind="secondary" icon="copy-outline" title="Copy link" onPress={() => Clipboard.setStringAsync(lookUrl(open.token)).then(() => toast('Link copied'))} />
              {Platform.OS === 'web' && <Btn style={{ flex: 1 }} small kind="secondary" icon="download-outline" title="Open full size" onPress={() => window.open(`${lookUrl(open.token)}/image`, '_blank')} />}
            </Row>
            <Btn kind="danger" icon="trash-outline" title="Delete picture" onPress={() => deletePreview(open)} />
          </>
        )}
      </Sheet>

      <Sheet visible={!!adding} title="Customer photo" onClose={() => setAdding(null)}>
        {adding && (
          <>
            <View style={{ alignItems: 'center' }}>
              <Image source={{ uri: adding.image }} style={{ width: 150, height: 200, borderRadius: 12 }} />
            </View>
            <Pressable onPress={() => setAdding({ ...adding, consent: !adding.consent })} accessibilityRole="checkbox" accessibilityState={{ checked: adding.consent }} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
              <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: th.primary, backgroundColor: adding.consent ? th.primary : 'transparent', marginTop: 2 }} />
              <Txt style={{ flex: 1 }}>{`${client?.name ?? 'The customer'} agreed that this photo may be kept and used to make AI try-on pictures of their designs.`}</Txt>
            </Pressable>
            <Btn title="Save photo" icon="checkmark" disabled={!adding.consent} onPress={savePhoto} />
          </>
        )}
      </Sheet>
      <NewClientSheet name={newClient} onClose={() => setNewClient(null)} onSaved={(c) => (clients.setData([c, ...(clients.data ?? [])]), setClientId(c.id), setPhotoId(''))} />
    </Screen>
  );
}
