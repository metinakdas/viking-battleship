import { useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type TextInput, type TextStyle } from 'react-native';

import { t, upperLocale } from '@/i18n';
import { services } from '@/services';
import {
  AuthError,
  checkNickname,
  isValidEmail,
  isValidPassword,
  type AuthErrorCode,
} from '@/services/auth';
import { hudScore } from '@/features/records/score';
import { useAuthStore } from '@/store/authStore';
import { useQuickPlayStore } from '@/store/quickPlayStore';

import { BackIcon, SettingsButton } from '../chrome';
import {
  Frame,
  Hud,
  PixelArtView,
  PxButton,
  PxInput,
  Stage,
  Txt,
  useLayout,
  IconButton,
} from '../kit';
import {
  M,
  MBrand,
  MButton,
  MGearButton,
  MInput,
  MPanel,
  MScreen,
  MTitle,
  type MInputProps,
} from '../mobile';
import { A, DIM, hudShadow, titleShadow, themed } from '../theme';
import { phoneBtn, PhoneFormScroll, phoneLabel, PhoneLabel } from './InfoScreens';
import { AvatarPicker, LangChips, OrDivider, SOCIAL_LOGIN_SUPPORTED, SocialRow } from './QuickPlay';
import type { SocialProvider } from '../quickPlayIcons';

/** play: hızlı oyun (avatar + ad + dil → OYNA); login/register: e-posta ile hesap. */
type Mode = 'play' | 'login' | 'register';
type Errors = Partial<Record<'name' | 'email' | 'password' | 'form', string>>;

const err = (code: AuthErrorCode) => t(`auth.errors.${code}`).toLocaleUpperCase(upperLocale());

/**
 * Giriş (tasarım §5.1): ortada çift çerçeveli kart, HUD, alt satır. Açılışta hızlı oyun
 * (gartic.io benzeri): üstte avatar seçici, kaptan adı, dil, tek dokunuşla OYNA (anonim oturum)
 * ve sosyal giriş (Google, X, GitHub). E-posta ile giriş/kayıt alttaki bağlantılardan.
 */
export function LoginScreen({
  initialMode = 'play',
  hiScore = '050000',
  returnPath = '/lobby',
  onSuccess,
  onBack,
}: {
  /** "◀": giriş/kayıt formundan hızlı oyuna; hızlı oyundan kapağa. */
  onBack?: () => void;
  initialMode?: Mode;
  /** Sosyal girişten dönünce gidilecek uygulama içi yol (ör. paylaşılan oda). */
  returnPath?: string;
  /** HUD: rekor tablosunun zirvesi. */
  hiScore?: string;
  onSuccess: () => void;
}) {
  const store = useAuthStore();
  const { portrait, phone } = useLayout();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Hızlı oyun seçimleri cihazda saklanır: dönen oyuncu yalnızca OYNA'ya basar.
  const nickname = useQuickPlayStore((s) => s.nickname);
  const setNickname = useQuickPlayStore((s) => s.setNickname);
  const avatar = useQuickPlayStore((s) => s.avatar);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [social, setSocial] = useState<SocialProvider | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Atış oyunu: denize tıklayıp batırılan gemilerin puanı (1UP).
  const [shipScore, setShipScore] = useState(0);
  const passwordRef = useRef<TextInput>(null);
  const emailRef = useRef<TextInput>(null);
  // Gerçek sunucuda giriş e-postayla; kayıt formunda bu alan yine kaptan adıdır.
  const emailLogin = mode === 'login' && services.auth.loginWithEmailOnly === true;

  const go = (next: Mode) => {
    setMode(next);
    setErrors({});
  };

  const run = async (check: Errors, action: () => Promise<void>) => {
    setErrors(check);
    if (Object.values(check).some(Boolean)) return;
    setBusy(true);
    try {
      await action();
      onSuccess();
    } catch (e) {
      const code: AuthErrorCode | null = e instanceof AuthError ? e.code : null;
      // Girişte tek alan var (kullanıcı adı ya da e-posta): e-posta hatası oraya.
      if (mode === 'login' && code === 'invalid_email') setErrors({ name: err(code) });
      else if (code === 'invalid_email' || code === 'email_taken') setErrors({ email: err(code) });
      else if (code === 'weak_password') setErrors({ password: err(code) });
      else if (code === 'invalid_nickname' || code === 'name_taken') setErrors({ name: err(code) });
      else
        setErrors({
          form: code ? err(code) : t('auth.errors.unknown').toLocaleUpperCase(upperLocale()),
        });
    } finally {
      setBusy(false);
    }
  };

  /** Kısa bilgi satırı (ör. çevrimdışı modda sosyal giriş yok); birkaç saniye sonra kaybolur. */
  const flash = (text: string) => {
    clearTimeout(toastTimer.current);
    setToast(text);
    toastTimer.current = setTimeout(() => setToast(null), 2800);
  };

  const play = () => {
    if (busy) return;
    void run({ name: checkNickname(nickname) ? err('invalid_nickname') : undefined }, () =>
      store.continueAsGuest(nickname, avatar),
    );
  };

  const signInWith = async (provider: SocialProvider) => {
    const start = services.auth.signInWithProvider?.bind(services.auth);
    if (!start) {
      flash(t('arcade.login.quick.offline'));
      return;
    }
    setSocial(provider);
    try {
      // Sayfa sağlayıcıya yönlenir; tarayıcıda geri gelinirse düğmeler yeniden açılsın.
      await start(provider, returnPath);
      setTimeout(() => setSocial(null), 8000);
    } catch (e) {
      setSocial(null);
      flash(err(e instanceof AuthError ? e.code : 'oauth_failed'));
    }
  };

  const submit = () => {
    if (mode === 'play') return play();
    if (mode === 'login') {
      return run(
        {
          name: name.trim()
            ? undefined
            : t('auth.errors.required').toLocaleUpperCase(upperLocale()),
          password: password
            ? undefined
            : t('auth.errors.required').toLocaleUpperCase(upperLocale()),
        },
        () => store.login(name, password),
      );
    }
    return run(
      {
        name: checkNickname(name) ? err('invalid_nickname') : undefined,
        email: isValidEmail(email) ? undefined : err('invalid_email'),
        password: isValidPassword(password) ? undefined : err('weak_password'),
      },
      () => store.register({ displayName: name, email, password }),
    );
  };

  const primaryLabel =
    mode === 'login' ? t('arcade.login.submit') : t('arcade.login.registerSubmit');
  const goBack = () => (mode !== 'play' ? go('play') : onBack?.());

  // Telefon: tuval yok; tek kart, gerçek css px. Klavye açılınca yerleşim küçülmez (MScreen),
  // alanlar kendiliğinden odaklanmaz (ekran klavyesi misafir düğmesini örtmesin).
  if (phone && mode === 'play') {
    return (
      <MScreen
        titleNode={<MBrand />}
        onBack={onBack}
        right={<MGearButton />}
        dim={DIM.login}
        scroll={false}
        bleed
      >
        <PhoneFormScroll>
          <MPanel style={ps.card}>
            <AvatarPicker phone />
            <PhoneField
              label={t('arcade.login.captainName')}
              value={nickname}
              onChangeText={setNickname}
              maxLength={16}
              autoCorrect={false}
              autoComplete="off"
              error={errors.name}
              returnKeyType="go"
              onSubmitEditing={play}
            />
            <LangChips phone />
            {errors.form ? (
              <Txt size={M.vt.body} color={A.red} align="center" role="alert">
                {errors.form}
              </Txt>
            ) : null}
            <MButton
              label={busy ? t('arcade.login.wait') : t('arcade.login.quick.play')}
              size={M.press.title}
              onPress={play}
              aria-busy={busy}
              style={ps.playBtn}
            />
            {SOCIAL_LOGIN_SUPPORTED ? (
              <>
                <OrDivider phone label={t('arcade.login.quick.orWith')} notice={toast} />
                <SocialRow phone busy={social} onPick={signInWith} />
              </>
            ) : null}
            <PhoneLink
              label={t('arcade.login.quick.haveAccount')}
              color={A.cyan}
              onPress={() => go('login')}
            />
            <PhoneLink
              label={t('arcade.login.register')}
              color={A.pink}
              onPress={() => go('register')}
            />
          </MPanel>
        </PhoneFormScroll>
      </MScreen>
    );
  }

  if (phone) {
    const title =
      mode === 'login'
        ? t('arcade.login.mobile.loginTitle')
        : t('arcade.login.mobile.registerTitle');
    return (
      <MScreen
        titleNode={<MBrand />}
        onBack={goBack}
        right={<MGearButton />}
        dim={DIM.login}
        scroll={false}
        bleed
      >
        <PhoneFormScroll>
          <MPanel style={ps.card}>
            <View style={ps.head}>
              <PixelArtView art="emblem" width={64} height={56} />
              <MTitle>{title}</MTitle>
              <Txt size={M.vt.body} lh={1.15} align="center" color={A.cyan}>
                {t('arcade.login.tagline')}
              </Txt>
            </View>

            {
              <>
                <PhoneField
                  label={emailLogin ? t('arcade.login.email') : t('arcade.login.username')}
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType={emailLogin ? 'email-address' : 'default'}
                  autoComplete={emailLogin ? 'email' : 'username'}
                  error={errors.name}
                  returnKeyType="next"
                  onSubmitEditing={() =>
                    (mode === 'register' ? emailRef : passwordRef).current?.focus()
                  }
                />
                {mode === 'register' ? (
                  <PhoneField
                    ref={emailRef}
                    label={t('arcade.login.email')}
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
                ) : null}
                <PhoneField
                  ref={passwordRef}
                  label={t('arcade.login.password')}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  error={errors.password}
                  returnKeyType="go"
                  onSubmitEditing={submit}
                />
              </>
            }

            {errors.form ? (
              <Txt size={M.vt.body} color={A.red} align="center" role="alert">
                {errors.form}
              </Txt>
            ) : null}

            <MButton
              label={busy ? t('arcade.login.wait') : primaryLabel}
              size={phoneBtn()}
              onPress={submit}
              disabled={busy}
            />

            {mode === 'login' ? (
              <>
                <View style={ps.orRow} aria-hidden>
                  <View style={ps.orLine} />
                  <Txt size={M.vt.body} lh={1} color={A.muted}>
                    {t('arcade.login.or')}
                  </Txt>
                  <View style={ps.orLine} />
                </View>
                <MButton
                  variant="secondary"
                  accessibilityLabel={t('arcade.login.guest')}
                  onPress={() => go('play')}
                  style={ps.guestBtn}
                >
                  <Txt {...phoneLabel(M.press.label)} lh={1.4} align="center" color={A.cyan}>
                    {t('arcade.login.guestCta')}
                  </Txt>
                </MButton>
              </>
            ) : null}

            {mode === 'register' ? null : (
              <PhoneLink
                label={t('arcade.login.register')}
                color={A.pink}
                onPress={() => go('register')}
              />
            )}
          </MPanel>
        </PhoneFormScroll>
      </MScreen>
    );
  }

  const chrome = (
    <>
      {/* 1UP: bu ekranda batırdığın gemilerin puanı. HI-SCORE: rekor tablosunun zirvesi. */}
      {portrait ? (
        <>
          <Hud
            label="1UP"
            value={hudScore(shipScore)}
            style={[styles.hud, { left: 96, top: 40, width: 330 }]}
          />
          <Hud
            label="HI-SCORE"
            value={hiScore}
            style={[styles.hud, { left: 96, top: 82, width: 330 }]}
          />
        </>
      ) : (
        <>
          <Hud
            label="1UP"
            value={hudScore(shipScore)}
            style={[styles.hud, { left: 96, width: 480 }]}
          />
          <Hud
            label="HI-SCORE"
            value={hiScore}
            align="center"
            style={[styles.hud, { left: 660, width: 600 }]}
          />
        </>
      )}
      <SettingsButton style={portrait ? { right: 20, top: 24 } : undefined} />
      {onBack || mode !== 'play' ? (
        <View style={[styles.back, portrait && { left: 20, top: 24 }]}>
          <IconButton label={t('arcade.nav.back')} onPress={goBack}>
            <BackIcon />
          </IconButton>
        </View>
      ) : null}
      {portrait && mode === 'play' ? null : (
        <Txt
          font="press"
          size={24}
          align="center"
          color={A.hudSoft}
          shadow={hudShadow.textShadow}
          style={portrait ? styles.footerP : styles.footer}
        >
          {t('arcade.login.footer')}
        </Txt>
      )}
    </>
  );

  if (mode === 'play') {
    return (
      <Stage dim={DIM.login} onShipHit={(p) => setShipScore((v) => v + p)}>
        <View style={[styles.center, portrait && styles.centerP]} pointerEvents="box-none">
          <Frame
            color={A.text}
            shadow={18}
            style={[styles.card, portrait ? styles.quickCardP : styles.quickCard]}
          >
            <View style={portrait ? styles.quickTopP : styles.quickLeft}>
              <AvatarPicker phone={false} />
            </View>
            <View style={styles.quickRight}>
              {portrait ? null : (
                <View style={styles.titleBlock}>
                  <Txt
                    font="press"
                    size={36}
                    ls={3}
                    align="center"
                    color={A.yellow}
                    shadow={titleShadow(4).textShadow}
                    numberOfLines={1}
                    accessibilityRole="header"
                  >
                    AMİRAL BATTI
                  </Txt>
                  <Txt size={30} ls={4} color={A.cyan} align="center">
                    {t('arcade.login.quick.title')}
                  </Txt>
                </View>
              )}
              <View style={styles.fieldBlock}>
                <Txt size={28} lh={1} color={A.muted}>
                  {t('arcade.login.captainName')}
                </Txt>
                <PxInput
                  label={t('arcade.login.captainName')}
                  placeholder={t('arcade.login.captainName')}
                  value={nickname}
                  onChangeText={setNickname}
                  maxLength={16}
                  autoCorrect={false}
                  autoComplete="off"
                  error={errors.name}
                  returnKeyType="go"
                  onSubmitEditing={play}
                />
              </View>
              <LangChips phone={false} />
              {errors.form ? (
                <Txt size={30} color={A.red} align="center" role="alert">
                  {errors.form}
                </Txt>
              ) : null}
              <PxButton
                label={busy ? t('arcade.login.wait') : t('arcade.login.quick.play')}
                size={40}
                onPress={play}
                aria-busy={busy}
                style={[styles.stretch, styles.playBtn]}
              />
              {SOCIAL_LOGIN_SUPPORTED ? (
                <>
                  <OrDivider phone={false} label={t('arcade.login.quick.orWith')} notice={toast} />
                  <SocialRow phone={false} compact={portrait} busy={social} onPick={signInWith} />
                </>
              ) : null}
              <View style={styles.links}>
                <TextLink
                  label={t('arcade.login.quick.haveAccount')}
                  color={A.cyan}
                  onPress={() => go('login')}
                />
                <TextLink
                  label={t('arcade.login.register')}
                  color={A.pink}
                  onPress={() => go('register')}
                />
              </View>
            </View>
          </Frame>
        </View>
        {chrome}
      </Stage>
    );
  }

  return (
    <Stage dim={DIM.login} onShipHit={(p) => setShipScore((v) => v + p)}>
      <View style={styles.center} pointerEvents="box-none">
        <Frame color={A.text} shadow={18} style={styles.card}>
          <PixelArtView art="emblem" width={112} height={98} />
          <View style={styles.titleBlock}>
            <Txt
              font="press"
              size={40}
              ls={4}
              align="center"
              color={A.yellow}
              shadow={titleShadow(4).textShadow}
              numberOfLines={1}
              accessibilityRole="header"
            >
              AMİRAL BATTI
            </Txt>
            <Txt size={34} ls={6} color={A.cyan} align="center">
              {t('arcade.login.tagline')}
            </Txt>
          </View>

          <View style={styles.fields}>
            {
              <>
                <PxInput
                  label={emailLogin ? t('arcade.login.email') : t('arcade.login.username')}
                  placeholder={emailLogin ? t('arcade.login.email') : t('arcade.login.username')}
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="none"
                  keyboardType={emailLogin ? 'email-address' : 'default'}
                  autoComplete={emailLogin ? 'email' : 'username'}
                  error={errors.name}
                  returnKeyType="next"
                  onSubmitEditing={() =>
                    (mode === 'register' ? emailRef : passwordRef).current?.focus()
                  }
                  autoFocus
                />
                {mode === 'register' ? (
                  <PxInput
                    ref={emailRef}
                    label={t('arcade.login.email')}
                    placeholder={t('arcade.login.email')}
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                    autoComplete="email"
                    error={errors.email}
                    returnKeyType="next"
                    onSubmitEditing={() => passwordRef.current?.focus()}
                  />
                ) : null}
                <PxInput
                  ref={passwordRef}
                  label={t('arcade.login.password')}
                  placeholder={t('arcade.login.password')}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  error={errors.password}
                  returnKeyType="go"
                  onSubmitEditing={submit}
                />
              </>
            }
          </View>

          {errors.form ? (
            <Txt size={30} color={A.red} align="center" role="alert">
              {errors.form}
            </Txt>
          ) : null}

          <PxButton
            label={busy ? t('arcade.login.wait') : primaryLabel}
            onPress={submit}
            disabled={busy}
            style={styles.stretch}
          />

          {/* Hesabı olmayan için en kısa yol: misafir. Girişin hemen altında, tam genişlik ve dikkat çekici. */}
          {mode === 'login' ? (
            <>
              <View style={styles.orRow} aria-hidden>
                <View style={styles.orLine} />
                <Txt size={28} color={A.muted}>
                  {t('arcade.login.or')}
                </Txt>
                <View style={styles.orLine} />
              </View>
              <PxButton
                variant="secondary"
                accessibilityLabel={t('arcade.login.guest')}
                onPress={() => go('play')}
                style={[styles.stretch, styles.guestBtn]}
              >
                <Txt font="press" size={24} align="center" color={A.cyan}>
                  {t('arcade.login.guestCta')}
                </Txt>
              </PxButton>
            </>
          ) : null}

          <View style={styles.links}>
            {mode === 'login' ? (
              <View />
            ) : (
              <TextLink
                label={t('arcade.login.back')}
                color={A.periwinkle}
                onPress={() => go('play')}
              />
            )}
            {mode === 'register' ? null : (
              <TextLink
                label={t('arcade.login.register')}
                color={A.pink}
                onPress={() => go('register')}
              />
            )}
          </View>
        </Frame>
      </View>

      {chrome}
    </Stage>
  );
}

function TextLink({
  label,
  color,
  onPress,
}: {
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={8}>
      {({ hovered }: { hovered?: boolean }) => (
        <Txt size={34} color={color} style={hovered ? styles.underline : undefined}>
          {label}
        </Txt>
      )}
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    center: {
      ...StyleSheet.absoluteFill,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 128,
    },
    card: {
      width: 640,
      gap: 24,
      alignItems: 'center',
      padding: 48,
      backgroundColor: A.panel,
      backdropFilter: 'blur(4px)',
    } as object,
    centerP: { padding: 20, paddingTop: 120 },
    quickCard: { width: 1240, flexDirection: 'row', alignItems: 'center', gap: 56 },
    quickCardP: { width: 680, padding: 36, gap: 22 },
    quickLeft: { width: 420, alignItems: 'center', gap: 28 },
    quickTopP: { alignItems: 'center' },
    quickRight: { flex: 1, alignSelf: 'stretch', gap: 22, justifyContent: 'center' },
    fieldBlock: { gap: 10 },
    playBtn: { paddingVertical: 26 },
    titleBlock: { gap: 16, alignItems: 'center' },
    fields: { gap: 16, alignSelf: 'stretch' },
    stretch: { alignSelf: 'stretch' },
    orRow: { flexDirection: 'row', alignItems: 'center', gap: 14, alignSelf: 'stretch' },
    orLine: { flex: 1, height: 3, backgroundColor: A.lineDim },
    guestBtn: { borderColor: A.cyan, paddingVertical: 20 },
    links: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignSelf: 'stretch',
      paddingTop: 8,
    },
    hud: { position: 'absolute', top: 48 },
    back: { position: 'absolute', left: 24, top: 36, zIndex: 20 },
    footer: { position: 'absolute', bottom: 0, left: 447.32, width: 1000 },
    footerP: { position: 'absolute', bottom: 24, left: 20, width: 680 },
    underline: { textDecorationLine: 'underline' } as TextStyle,
  }),
);

/* ───────────── Telefon ───────────── */

/** Telefon form alanı: görünür etiket + terminal girişi (yer tutucu etiketle aynı). */
function PhoneField({ label, ...rest }: MInputProps) {
  return (
    <View style={ps.field}>
      <PhoneLabel>{label}</PhoneLabel>
      <MInput label={label} placeholder={label} {...rest} />
    </View>
  );
}

/** Yazı bağlantısı (ör. "KAYIT OL ▸"): en az 48 px yüksek dokunma alanı, basınca soluklaşır. */
function PhoneLink({
  label,
  color,
  onPress,
}: {
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [ps.link, pressed && ps.linkPressed]}
    >
      <Txt size={M.vt.big} lh={1} color={color}>
        {label}
      </Txt>
    </Pressable>
  );
}

const ps = themed(() =>
  StyleSheet.create({
    card: { gap: 14, paddingVertical: 20 },
    head: { alignItems: 'center', gap: 10, paddingBottom: 4 },
    field: { gap: 6 },
    orRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    orLine: { flex: 1, height: 2, backgroundColor: A.lineDim },
    guestBtn: { borderColor: A.cyan },
    playBtn: { minHeight: 60 },
    link: {
      minHeight: M.hit,
      alignSelf: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    linkPressed: { opacity: 0.6, transform: [{ translateY: 1 }] },
  }),
);

/* ───────────── Sosyal giriş dönüşü ───────────── */

/** /auth/callback: oturum açılırken kısa bekleme; başarısızsa hata ve girişe dönüş. */
export function AuthCallbackScreen({ failed, onBack }: { failed: boolean; onBack: () => void }) {
  const { phone } = useLayout();
  const title = failed ? t('arcade.login.quick.callbackFailed') : t('arcade.login.quick.signingIn');
  const detail = failed ? t('auth.errors.oauth_failed') : null;
  if (phone) {
    return (
      <MScreen titleNode={<MBrand />} right={<MGearButton />} dim={DIM.login}>
        <MPanel style={ps.card}>
          <View style={ps.head}>
            <PixelArtView art="emblem" width={64} height={56} />
            <MTitle>{title}</MTitle>
            {detail ? (
              <Txt size={M.vt.body} lh={1.15} align="center" color={A.textSoft} role="alert">
                {detail}
              </Txt>
            ) : null}
          </View>
          {failed ? (
            <MButton
              label={t('arcade.login.quick.backToLogin')}
              size={phoneBtn()}
              onPress={onBack}
            />
          ) : null}
        </MPanel>
      </MScreen>
    );
  }
  return (
    <Stage dim={DIM.login}>
      <View style={styles.center} pointerEvents="box-none">
        <Frame color={A.text} shadow={18} style={styles.card}>
          <PixelArtView art="emblem" width={112} height={98} />
          <Txt
            font="press"
            size={32}
            align="center"
            color={A.yellow}
            shadow={titleShadow(4).textShadow}
            accessibilityRole="header"
          >
            {title}
          </Txt>
          {detail ? (
            <Txt size={32} align="center" color={A.textSoft} role="alert">
              {detail}
            </Txt>
          ) : null}
          {failed ? (
            <PxButton
              label={t('arcade.login.quick.backToLogin')}
              onPress={onBack}
              style={styles.stretch}
            />
          ) : null}
        </Frame>
      </View>
    </Stage>
  );
}
