import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { AUTH, AuthButton, AuthError, AuthShell } from '@/components/auth-art';
import { useAuth } from '@/lib/app-context';
import { claimSocial } from '@/lib/signin';

/** Google and Facebook send people back here: sign in, or go on to name the business. */
export default function Social() {
  const { code, error: failed } = useLocalSearchParams<{ code?: string; error?: string }>();
  const { adoptSession } = useAuth();
  const [error, setError] = useState('');

  useEffect(() => {
    let gone = false;
    if (failed || !code) {
      setError(failed === 'cancelled' ? 'Sign-in was cancelled.' : 'That sign-in did not work. Please try again.');
      return;
    }
    claimSocial(code)
      .then(async (r) => {
        if (gone) return;
        if ('signup' in r) router.replace({ pathname: '/signup', params: { social: code } });
        else await adoptSession(r);
      })
      .catch((e) => !gone && setError(e.message));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, failed]);

  return (
    <AuthShell title={error ? 'Could not sign in' : 'Signing you in…'}>
      {error ? (
        <>
          <AuthError text={error} />
          <AuthButton title="Back to login" onPress={() => router.replace('/login')} />
        </>
      ) : (
        <ActivityIndicator color={AUTH.accent} size="large" />
      )}
    </AuthShell>
  );
}
