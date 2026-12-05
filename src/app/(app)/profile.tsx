import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View, type TextInput } from 'react-native';

import { PxButton, PxInput, Txt, useLayout } from '@/features/arcade/kit';
import { M, MButton, MInput, MPanel, MTitle } from '@/features/arcade/mobile';
import { phoneBtn, PhoneLabel, ProfileScreen } from '@/features/arcade/screens/InfoScreens';
import { A } from '@/features/arcade/theme';
import { summarize } from '@/features/records/score';
import { t, upperLocale } from '@/i18n';
import { services } from '@/services';
import { AuthError, checkNickname, isValidEmail, isValidPassword } from '@/services/auth';
import { useAuthStore } from '@/store/authStore';
import { useRecordsStore } from '@/store/recordsStore';

const up = (s: string) => s.toLocaleUpperCase(upperLocale());

/** Kaptan kartı: istatistikler, son seferler, misafiri hesaba dönüştürme, çıkış. */
export default function Profile() {
  const player = useAuthStore((s) => s.player);
  const upgrade = useAuthStore((s) => s.upgradeGuestToAccount);
  const logout = useAuthStore((s) => s.logout);
  const records = useRecordsStore((s) => s.records);
  const [email, setEmail] = useState<string | null>(null);
  const { phone } = useLayout();

  useEffect(() => {
    if (!player || player.isGuest) return;
    let alive = true;
    void services.auth.getProfile(player.id).then((p) => alive && setEmail(p?.email ?? null));
    return () => {
      alive = false;
    };
  }, [player]);

  if (!player) return null;
  const mine = records.filter((r) => r.playerId === player.id);
  const signOut = () => {
    void logout().then(() => router.replace('/'));
  };

  return (
    <ProfileScreen
      name={player.displayName}
      avatar={player.avatar}
      isGuest={player.isGuest}
      email={email}
      summary={summarize(records, player.id)}
      recent={mine.slice(-6).reverse()}
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/lobby'))}
      account={
        phone ? (
          // Telefon: rekorlar alt sekmede; burada yalnızca hesap ve çıkış.
          <>
            {player.isGuest ? (
              <UpgradeForm initialName={player.displayName} onSubmit={upgrade} phone />
            ) : (
              <>
                <MTitle>{t('arcade.profile.accountTitle')}</MTitle>
                <MPanel>
                  <Txt size={M.vt.body} lh={1.15} color={A.textSoft}>
                    {t('arcade.profile.accountText')}
                  </Txt>
                </MPanel>
              </>
            )}
            <MButton
              label={t('arcade.profile.logout')}
              size={phoneBtn()}
              variant="danger"
              onPress={signOut}
            />
          </>
        ) : player.isGuest ? (
          <>
            <UpgradeForm initialName={player.displayName} onSubmit={upgrade} />
            <PxButton label={t('arcade.profile.logout')} variant="secondary" onPress={signOut} />
          </>
        ) : (
          <>
            <Txt font="press" size={28} color={A.yellow} accessibilityRole="header">
              {t('arcade.profile.accountTitle')}
            </Txt>
            <Txt size={34} color={A.textSoft}>
              {t('arcade.profile.accountText')}
            </Txt>
            <View style={{ flex: 1 }} />
            <PxButton
              label={t('arcade.profile.scores')}
              variant="secondary"
              onPress={() => router.push('/scores')}
            />
            <PxButton label={t('arcade.profile.logout')} variant="secondary" onPress={signOut} />
          </>
        )
      }
    />
  );
}

function UpgradeForm({
  initialName,
  onSubmit,
  phone,
}: {
  initialName: string;
  onSubmit: (input: { displayName: string; email: string; password: string }) => Promise<void>;
  /** Telefon görünümü (gerçek css px, görünür etiketler). */
  phone?: boolean;
}) {
  // Misafir adları benzersiz değil; hesapta ad alınmışsa burada değiştirilebilir.
  const [name, setName] = useState(initialName);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{
    name?: string;
    email?: string;
    password?: string;
    form?: string;
  }>({});
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<TextInput>(null);
  const passwordRef = useRef<TextInput>(null);

  const submit = async () => {
    const check = {
      name: checkNickname(name) ? up(t('auth.errors.invalid_nickname')) : undefined,
      email: isValidEmail(email) ? undefined : up(t('auth.errors.invalid_email')),
      password: isValidPassword(password) ? undefined : up(t('auth.errors.weak_password')),
    };
    setErrors(check);
    if (check.name || check.email || check.password) return;
    setBusy(true);
    try {
      await onSubmit({ displayName: name, email, password });
    } catch (e) {
      const code = e instanceof AuthError ? e.code : null;
      if (code === 'email_taken' || code === 'invalid_email')
        setErrors({ email: up(t(`auth.errors.${code}`)) });
      else if (code === 'name_taken' || code === 'invalid_nickname')
        setErrors({ name: up(t(`auth.errors.${code}`)) });
      else setErrors({ form: up(code ? t(`auth.errors.${code}`) : t('auth.errors.unknown')) });
    } finally {
      setBusy(false);
    }
  };

  if (phone) {
    // Görünür etiket + aynı yer tutucu; "ileri" tuşu sıradaki alana geçer.
    const field = (label: string) => ({ label, placeholder: label });
    return (
      <>
        <MTitle>{t('arcade.profile.upgradeTitle')}</MTitle>
        <MPanel style={{ gap: 14 }}>
          <Txt size={M.vt.body} lh={1.15} color={A.textSoft}>
            {t('arcade.profile.upgradeText')}
          </Txt>
          <View style={{ gap: 6 }}>
            <PhoneLabel>{t('arcade.login.captainName')}</PhoneLabel>
            <MInput
              {...field(t('arcade.login.captainName'))}
              value={name}
              onChangeText={setName}
              maxLength={16}
              autoCorrect={false}
              error={errors.name}
              returnKeyType="next"
              onSubmitEditing={() => emailRef.current?.focus()}
            />
          </View>
          <View style={{ gap: 6 }}>
            <PhoneLabel>{t('arcade.login.email')}</PhoneLabel>
            <MInput
              ref={emailRef}
              {...field(t('arcade.login.email'))}
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              autoComplete="email"
              error={errors.email}
              returnKeyType="next"
              onSubmitEditing={() => passwordRef.current?.focus()}
            />
          </View>
          <View style={{ gap: 6 }}>
            <PhoneLabel>{t('arcade.login.password')}</PhoneLabel>
            <MInput
              ref={passwordRef}
              {...field(t('arcade.login.password'))}
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoComplete="new-password"
              error={errors.password}
              returnKeyType="go"
              onSubmitEditing={submit}
            />
          </View>
          {errors.form ? (
            <Txt size={M.vt.body} color={A.red} role="alert">
              {errors.form}
            </Txt>
          ) : null}
          <MButton
            label={busy ? t('arcade.login.wait') : t('arcade.profile.upgradeSubmit')}
            size={phoneBtn()}
            disabled={busy}
            onPress={submit}
          />
        </MPanel>
      </>
    );
  }

  return (
    <>
      <Txt font="press" size={28} color={A.yellow} accessibilityRole="header">
        {t('arcade.profile.upgradeTitle')}
      </Txt>
      <Txt size={34} color={A.textSoft}>
        {t('arcade.profile.upgradeText')}
      </Txt>
      <PxInput
        label={t('arcade.login.captainName')}
        placeholder={t('arcade.login.captainName')}
        value={name}
        onChangeText={setName}
        maxLength={16}
        error={errors.name}
      />
      <PxInput
        label={t('arcade.login.email')}
        placeholder={t('arcade.login.email')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        keyboardType="email-address"
        autoComplete="email"
        error={errors.email}
      />
      <PxInput
        label={t('arcade.login.password')}
        placeholder={t('arcade.login.password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        error={errors.password}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      {errors.form ? (
        <Txt size={30} color={A.red} role="alert">
          {errors.form}
        </Txt>
      ) : null}
      <View style={{ flex: 1 }} />
      <PxButton
        label={busy ? t('arcade.login.wait') : t('arcade.profile.upgradeSubmit')}
        disabled={busy}
        onPress={submit}
      />
    </>
  );
}
