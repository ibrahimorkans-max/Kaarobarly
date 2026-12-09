import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';
import { garmentOf, type DesignConfig, type GarmentTemplate } from '@/lib/shared';

/** Darken (k < 1) or lighten (k > 1) a #RRGGBB colour. */
export function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(k > 1 ? v + (255 - v) * (k - 1) : v * k))));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
const light = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) * 0.3 + ((n >> 8) & 255) * 0.59 + (n & 255) * 0.11 > 150;
};

const TOP_LEN: Record<string, number> = {
  shirt: 150, blouse: 140, kids_shirt: 145, uniform: 150, kids_dress: 190, waistcoat: 140, blazer: 155, suit: 155,
  kurta: 200, shalwar_kameez: 205, ladies_suit: 205, dress: 215, custom_outfit: 205, sherwani: 228, abaya: 280, bridal: 240,
};
const NO_TOP = ['trouser', 'pajama', 'shalwar', 'kids_trouser', 'skirt'];
const WITH_BOTTOM = ['shalwar_kameez', 'ladies_suit', 'suit', 'uniform', 'bridal', 'sherwani', 'kurta', 'custom_outfit', 'trouser', 'pajama', 'shalwar', 'kids_trouser'];

/**
 * A flat drawing of the garment that follows the chosen colour, collar, sleeves, buttons, pockets,
 * embroidery and trouser style. It is a sketch for agreeing the design, not a photo.
 */
export function GarmentPreview({ config, custom = [], size = 220 }: { config: DesignConfig; custom?: GarmentTemplate[]; size?: number }) {
  const g = garmentOf(config.garment, custom);
  const o = config.options;
  const base = config.colorHex || '#F7F7F2';
  const edge = shade(base, 0.62);
  const detail = light(base) ? shade(base, 0.5) : shade(base, 1.6);
  const gold = '#C8A24A';
  const key = g.key;
  const hasTop = !NO_TOP.includes(key);
  const hem = hasTop ? (TOP_LEN[key] ?? 200) : 30;
  const sleeveless = key === 'waistcoat' || /sleeveless/i.test(o.sleeve ?? '');
  const flare = key === 'abaya' || key === 'dress' || key === 'bridal' || key === 'kids_dress' ? 22 : key === 'sherwani' ? 6 : 10;
  const body = `M86 34 Q100 40 114 34 L140 42 Q146 70 146 96 L${146 + flare} ${hem} L${54 - flare} ${hem} L54 96 Q54 70 60 42 Z`;
  const showBottom = WITH_BOTTOM.includes(key) || /trouser|shalwar|pajama|churidar|patiala|tulip|pant/i.test(o.trouser ?? '') && !['skirt', 'abaya', 'dress', 'blouse', 'waistcoat', 'shirt', 'blazer', 'kids_shirt', 'kids_dress'].includes(key);
  const trouser = (o.trouser ?? (key === 'trouser' ? 'Straight trouser' : 'Shalwar')).toLowerCase();
  const bottomTop = hasTop ? Math.min(hem - 30, 190) : 30;

  // sleeves
  let sleeves: string[] = [];
  const s = (o.sleeve ?? 'Full sleeves').toLowerCase();
  if (hasTop && !sleeveless) {
    const end = s.includes('half') ? 92 : s.includes('three') ? 126 : s.includes('cap') ? 62 : s.includes('puff') ? 80 : 156;
    const out = s.includes('bell') ? 18 : 0;
    const L = s.includes('puff')
      ? `M60 42 Q28 50 36 ${end} L58 ${end - 6} L58 66 Z`
      : `M60 42 L${40 - (end - 42) * 0.12} ${end - 4} L${36 - out - (end - 42) * 0.12} ${end} L${58 - (end - 42) * 0.06 + out * 0.2} ${end} L58 70 Z`;
    const R = L.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_m, x, y) => `${200 - Number(x)} ${y}`);
    sleeves = [L, R];
  }
  const cuffY = s.includes('half') ? 92 : s.includes('three') ? 126 : 156;
  const cuff = hasTop && !sleeveless && !/no cuff/i.test(o.cuff ?? '') && !s.includes('cap') && !s.includes('puff') && !s.includes('bell');

  // collar / neck
  const collar = (o.collar ?? (g.group === 'women' ? '' : 'Ban collar')).toLowerCase();
  const neck = (o.neck ?? '').toLowerCase();
  let neckPath = 'M86 34 Q100 46 114 34';
  if (neck.includes('v') || collar.includes('v-neck')) neckPath = 'M86 34 L100 62 L114 34';
  else if (neck.includes('square')) neckPath = 'M88 34 L88 52 L112 52 L112 34';
  else if (neck.includes('sweetheart')) neckPath = 'M86 34 Q90 56 100 52 Q110 56 114 34';
  else if (neck.includes('boat') || collar.includes('boat')) neckPath = 'M78 38 Q100 46 122 38';
  else if (neck.includes('keyhole')) neckPath = 'M86 34 Q100 46 114 34 M100 42 L100 58';
  const band = collar.includes('ban') || collar.includes('mandarin') || collar.includes('sherwani');
  const bandH = collar.includes('sherwani') ? 12 : 7;
  const shirtCollar = collar.includes('shirt');

  // front opening and buttons
  const btn = (o.buttons ?? '').toLowerCase();
  const placketEnd = key === 'sherwani' || key === 'waistcoat' || key === 'blazer' || key === 'suit' || key === 'abaya' ? hem - 6 : key === 'shirt' || key === 'kids_shirt' || key === 'uniform' ? hem - 6 : 92;
  const nButtons = btn.includes('single') ? 1 : Math.max(3, Math.round((placketEnd - 46) / 20));
  const buttons = hasTop && !btn.includes('hidden') && !btn.includes('zip') && btn !== '' ? Array.from({ length: nButtons }, (_, i) => 50 + i * ((placketEnd - 54) / Math.max(1, nButtons - 1 || 1))) : [];
  const lapels = key === 'blazer' || key === 'suit';

  // embroidery
  const emb = (o.embroidery ?? 'None').toLowerCase();
  const embColor = emb.includes('tilla') || emb.includes('zari') ? gold : detail;
  const neckEmb = emb.includes('neck') || emb.includes('light') || emb.includes('full') || emb.includes('hand') || emb.includes('machine') || emb.includes('mirror');
  const fullEmb = emb.includes('full') || emb.includes('hand') || key === 'bridal' && emb !== 'none';
  const dots: [number, number][] = [];
  if (hasTop && fullEmb) for (let y = 70; y < hem - 12; y += 16) for (let x = 66 + ((y / 16) % 2) * 8; x < 136; x += 16) dots.push([x, y]);
  const hemDots: number[] = hasTop && emb !== 'none' ? Array.from({ length: 12 }, (_, i) => 54 - flare + 6 + i * ((92 + flare * 2 - 12) / 11)) : [];

  const pocket = (o.pocket ?? '').toLowerCase();
  const decor = (o.decor ?? '').toLowerCase();

  return (
    <Svg width={size} height={size * 1.5} viewBox="0 0 200 300">
      {/* trouser / shalwar */}
      {showBottom && (
        <G>
          {trouser.includes('shalwar') || trouser.includes('patiala') || trouser.includes('tulip') ? (
            <Path d={`M66 ${bottomTop} L134 ${bottomTop} Q${trouser.includes('patiala') ? 170 : 156} 230 132 286 L110 288 L100 ${bottomTop + 40} L90 288 L68 286 Q${trouser.includes('patiala') ? 30 : 44} 230 66 ${bottomTop} Z`} fill={shade(base, 0.96)} stroke={edge} strokeWidth={1.4} />
          ) : trouser.includes('churidar') ? (
            <Path d={`M72 ${bottomTop} L128 ${bottomTop} L118 288 L104 288 L100 ${bottomTop + 40} L96 288 L82 288 Z`} fill={shade(base, 0.96)} stroke={edge} strokeWidth={1.4} />
          ) : (
            <Path d={`M70 ${bottomTop} L130 ${bottomTop} L128 288 L106 288 L100 ${bottomTop + 36} L94 288 L72 288 Z`} fill={key === 'suit' ? base : shade(base, 0.96)} stroke={edge} strokeWidth={1.4} />
          )}
          {trouser.includes('churidar') && [250, 262, 274].map((y) => <Path key={y} d={`M84 ${y} q8 -4 14 0 M102 ${y} q8 -4 14 0`} stroke={edge} strokeWidth={1} fill="none" />)}
          {trouser.includes('tulip') && <Path d="M76 286 Q88 268 98 286 M102 286 Q112 268 124 286" stroke={edge} strokeWidth={1} fill="none" />}
        </G>
      )}
      {key === 'skirt' && <Path d="M70 30 L130 30 L160 280 L40 280 Z" fill={base} stroke={edge} strokeWidth={1.4} />}

      {hasTop && (
        <G>
          {sleeves.map((d, i) => (
            <Path key={i} d={d} fill={base} stroke={edge} strokeWidth={1.4} strokeLinejoin="round" />
          ))}
          {cuff && (
            <>
              <Rect x={s.includes('three') ? 21 : s.includes('half') ? 27 : 17} y={cuffY - 8} width={24} height={8} rx={/round/i.test(o.cuff ?? '') ? 4 : 1} fill={shade(base, 0.9)} stroke={edge} strokeWidth={1} />
              <Rect x={200 - (s.includes('three') ? 21 : s.includes('half') ? 27 : 17) - 24} y={cuffY - 8} width={24} height={8} rx={/round/i.test(o.cuff ?? '') ? 4 : 1} fill={shade(base, 0.9)} stroke={edge} strokeWidth={1} />
            </>
          )}
          <Path d={body} fill={base} stroke={edge} strokeWidth={1.6} strokeLinejoin="round" />
          {/* side slits of a kameez or kurta */}
          {['kurta', 'shalwar_kameez', 'ladies_suit', 'custom_outfit', 'sherwani'].includes(key) && (
            <>
              <Line x1={54 - flare + 2} y1={hem} x2={54 - flare * 0.4} y2={hem - 40} stroke={edge} strokeWidth={1.2} />
              <Line x1={146 + flare - 2} y1={hem} x2={146 + flare * 0.4} y2={hem - 40} stroke={edge} strokeWidth={1.2} />
            </>
          )}
          {lapels && <Path d="M86 34 L100 96 L114 34 M86 34 L76 70 L96 90 M114 34 L124 70 L104 90" fill="none" stroke={edge} strokeWidth={1.4} />}
          {!lapels && <Path d={neckPath} fill="none" stroke={edge} strokeWidth={1.6} />}
          {band && <Rect x={86} y={34 - bandH + 4} width={28} height={bandH} rx={2} fill={shade(base, 0.92)} stroke={edge} strokeWidth={1.2} />}
          {shirtCollar && <Path d="M86 34 L92 52 L100 40 L108 52 L114 34" fill={shade(base, 0.94)} stroke={edge} strokeWidth={1.2} />}
          {/* placket */}
          {hasTop && !lapels && <Line x1={100} y1={40} x2={100} y2={placketEnd} stroke={edge} strokeWidth={btn.includes('zip') ? 2 : 1} strokeDasharray={btn.includes('zip') ? '2 2' : undefined} />}
          {buttons.map((y, i) => (
            <Circle key={i} cx={100} cy={y} r={btn.includes('stud') ? 1.8 : 2.6} fill={btn.includes('fancy') ? gold : detail} stroke={edge} strokeWidth={0.5} />
          ))}
          {(pocket.includes('chest') || pocket.includes('both')) && <Rect x={112} y={64} width={18} height={16} rx={1} fill="none" stroke={edge} strokeWidth={1.1} />}
          {(pocket.includes('side') || pocket.includes('both')) && (
            <>
              <Line x1={56} y1={hem * 0.62} x2={58} y2={hem * 0.62 + 22} stroke={edge} strokeWidth={1.2} />
              <Line x1={144} y1={hem * 0.62} x2={142} y2={hem * 0.62 + 22} stroke={edge} strokeWidth={1.2} />
            </>
          )}
          {/* embroidery */}
          {neckEmb && emb !== 'none' && (
            <Path d={neckPath.split(' M')[0].replace(/(\d+) 34/g, (_m, x) => `${x} 36`)} fill="none" stroke={embColor} strokeWidth={4} strokeDasharray="2 3" opacity={0.9} />
          )}
          {neckEmb && emb !== 'none' && !lapels && <Line x1={96} y1={44} x2={96} y2={Math.min(placketEnd, 96)} stroke={embColor} strokeWidth={2} strokeDasharray="2 3" />}
          {neckEmb && emb !== 'none' && !lapels && <Line x1={104} y1={44} x2={104} y2={Math.min(placketEnd, 96)} stroke={embColor} strokeWidth={2} strokeDasharray="2 3" />}
          {dots.map(([x, y], i) =>
            emb.includes('mirror') ? <Circle key={i} cx={x} cy={y} r={2.6} fill="#E8EEF2" stroke={embColor} strokeWidth={0.8} /> : <Path key={i} d={`M${x} ${y - 3} L${x + 3} ${y} L${x} ${y + 3} L${x - 3} ${y} Z`} fill={embColor} opacity={0.8} />,
          )}
          {hemDots.map((x, i) => (
            <Circle key={i} cx={x} cy={hem - 6} r={emb.includes('mirror') ? 2.4 : 1.6} fill={emb.includes('mirror') ? '#E8EEF2' : embColor} stroke={embColor} strokeWidth={0.6} />
          ))}
          {(decor.includes('lace') || decor.includes('piping') || (o.stitching ?? '').toLowerCase().includes('piping')) && <Line x1={54 - flare} y1={hem - 1} x2={146 + flare} y2={hem - 1} stroke={decor.includes('lace') ? '#FFFFFF' : detail} strokeWidth={3} strokeDasharray={decor.includes('lace') ? '3 2' : undefined} />}
          {decor.includes('tassel') && [92, 108].map((x) => <Line key={x} x1={x} y1={40} x2={x} y2={70} stroke={gold} strokeWidth={1.6} />)}
          {decor.includes('sequin') && dots.slice(0, 40).map(([x, y], i) => <Circle key={`s${i}`} cx={x + 6} cy={y + 6} r={1} fill="#FFFFFF" />)}
        </G>
      )}
    </Svg>
  );
}
