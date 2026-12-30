import { View } from 'react-native';
import { Gradient, Txt } from '@/components/ui';
import { groupIban, payLines, type BusinessProfile } from '@/lib/shared';

type Pay = Pick<BusinessProfile, 'accountName' | 'accountNumber' | 'bankName' | 'iban' | 'bankDetails' | 'paymentInstructions'>;

/** The payment details as a bank card, like the one printed on invoices. */
export function PayCard({ b }: { b: Pay }) {
  const lines = payLines(b);
  const more = [b.bankDetails, b.paymentInstructions].filter(Boolean).join('\n');
  if (!lines.length && !more) return null;
  return (
    <Gradient style={{ width: '100%', maxWidth: 380, alignSelf: 'center', gap: 8 }}>
      <View style={{ width: 38, height: 28, borderRadius: 6, backgroundColor: '#E2C173', marginBottom: 4 }} />
      {lines.map(([k, v]) => (
        <View key={k}>
          <Txt v="small" style={{ color: 'rgba(255,255,255,0.85)' }}>{k}</Txt>
          <Txt style={{ color: '#fff', fontWeight: '700', fontSize: k === 'Account number' ? 20 : 15, letterSpacing: k === 'Account number' ? 1 : 0 }}>{k === 'IBAN' ? groupIban(v) : v}</Txt>
        </View>
      ))}
      {!!more && (
        <View style={lines.length ? { borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.3)', paddingTop: 8 } : undefined}>
          <Txt v="small" style={{ color: '#fff' }}>{more}</Txt>
        </View>
      )}
    </Gradient>
  );
}
