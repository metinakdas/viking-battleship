import { useState } from 'react';
import { PanResponder, Platform, Pressable, StyleSheet, View } from 'react-native';

import { isRtl, LOCALES, t } from '@/i18n';
import { AVATAR_COLORS, parseAvatar } from '@/services/auth/identity';
import { useQuickPlayStore } from '@/store/quickPlayStore';
import { useLocale, useSettingsStore } from '@/store/settingsStore';

import { AVATAR_TINTS } from '../avatarArt';
import { hoverable, Txt } from '../kit';
import { M, mPress } from '../mobile';
import { PixelAvatar } from '../PixelAvatar';
import { ArrowIcon, DiceIcon, SocialIcon, type SocialProvider } from '../quickPlayIcons';
import { A, themed, titleShadow } from '../theme';

/**
 * Hızlı oyun girişinin parçaları (gartic.io benzeri): avatar seçici, dil düğmeleri ve sosyal
 * giriş satırı. Masaüstü tuval pikseli (phone=false) ve telefon css pikseli (phone=true) aynı
 * bileşenle; yalnızca ölçüler değişir. Seçimler useQuickPlayStore'da (cihazda saklanır).
 */

/** Sosyal giriş yalnızca web'de: native uygulamada yönlendirme için expo-web-browser gerekir. */
export const SOCIAL_LOGIN_SUPPORTED = Platform.OS === 'web';

/** name: düğmede görünen ad; spoken: ekran okuyucu adı. X düğmesinde simge zaten "X". */
export const SOCIAL_PROVIDERS: readonly { id: SocialProvider; name: string; spoken: string }[] = [
  { id: 'google', name: 'GOOGLE', spoken: 'GOOGLE' },
  { id: 'x', name: 'TWITTER', spoken: 'X (TWITTER)' },
  { id: 'github', name: 'GITHUB', spoken: 'GITHUB' },
];

/** Avatarın erişilebilir adı: "KAPTAN · KIRMIZI". */
export function avatarLabel(avatar: string): string {
  const { figure, color } = parseAvatar(avatar);
  return (
    t(`arcade.login.quick.figures.${figure}`) + ' · ' + t(`arcade.login.quick.colors.${color}`)
  );
}

/* ───────────── Avatar seçici ───────────── */

export function AvatarPicker({ phone }: { phone: boolean }) {
  const avatar = useQuickPlayStore((s) => s.avatar);
  const stepFigure = useQuickPlayStore((s) => s.stepFigure);
  const shuffle = useQuickPlayStore((s) => s.shuffle);
  const setColor = useQuickPlayStore((s) => s.setColor);
  const { figure, color } = parseAvatar(avatar);
  // Telefonda satırlar sağdan sola aynalanır (dirProps): oklar her zaman dışa baksın.
  const mirrored = phone && isRtl();
  // Telefon: avatarı sağa/sola kaydırınca figür değişir (oklar da çalışır).
  const [swipe] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy),
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_, g) => {
        if (Math.abs(g.dx) < 28) return;
        const forward = isRtl() ? g.dx > 0 : g.dx < 0;
        useQuickPlayStore.getState().stepFigure(forward ? 1 : -1);
      },
    }),
  );
  const s = phone ? ps : ds;
  const avatarSize = phone ? 128 : 224;
  const arrowSize = phone ? 18 : 28;
  return (
    <View style={s.picker}>
      <View style={s.row}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('arcade.login.quick.prev')}
          onPress={() => stepFigure(-1)}
          style={phone ? pressStyle(s.arrow) : hoverable(s.arrow)}
        >
          <ArrowIcon dir={mirrored ? 'right' : 'left'} color={A.yellow} size={arrowSize} />
        </Pressable>
        <View
          style={s.frame}
          accessibilityRole="image"
          accessibilityLabel={t('arcade.login.quick.avatar') + ': ' + avatarLabel(avatar)}
          {...(phone ? swipe.panHandlers : null)}
        >
          <PixelAvatar avatar={avatar} size={avatarSize} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('arcade.login.quick.next')}
          onPress={() => stepFigure(1)}
          style={phone ? pressStyle(s.arrow) : hoverable(s.arrow)}
        >
          <ArrowIcon dir={mirrored ? 'left' : 'right'} color={A.yellow} size={arrowSize} />
        </Pressable>
      </View>
      <Txt
        {...(phone ? mPress(M.press.label) : { font: 'press' as const, size: 24 })}
        align="center"
        color={A.yellow}
        shadow={titleShadow(phone ? 1 : 2).textShadow}
        numberOfLines={1}
        accessibilityLiveRegion="polite"
      >
        {t(`arcade.login.quick.figures.${figure}`)}
      </Txt>
      <View style={s.swatches}>
        <View style={s.swatchRow} role="radiogroup" aria-label={t('arcade.login.quick.color')}>
          {AVATAR_COLORS.map((c) => {
            const on = c === color;
            return (
              <Pressable
                key={c}
                role="radio"
                aria-checked={on}
                accessibilityLabel={t(`arcade.login.quick.colors.${c}`)}
                onPress={() => setColor(c)}
                style={({ pressed }) => [
                  s.swatch,
                  { backgroundColor: AVATAR_TINTS[c][0] },
                  on && s.swatchOn,
                  pressed && s.pressed,
                ]}
              />
            );
          })}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('arcade.login.quick.random')}
          onPress={shuffle}
          style={phone ? pressStyle(s.dice) : hoverable(s.dice)}
        >
          <DiceIcon size={phone ? 22 : 34} />
        </Pressable>
      </View>
    </View>
  );
}

const pressStyle =
  (base: object) =>
  ({ pressed }: { pressed: boolean }) => [base, pressed && ps.pressed];

/* ───────────── Dil düğmeleri ───────────── */

/** Altı dil yan yana; dokununca arayüz hemen o dile geçer (ayarlar deposu, kalıcı). */
export function LangChips({ phone }: { phone: boolean }) {
  const current = useLocale();
  const setLocale = useSettingsStore((s) => s.setLocale);
  const s = phone ? ps : ds;
  return (
    <View style={s.langRow} role="radiogroup" aria-label={t('arcade.login.quick.language')}>
      {LOCALES.map((l) => {
        const on = l.id === current;
        return (
          <Pressable
            key={l.id}
            role="radio"
            aria-checked={on}
            accessibilityLabel={l.name}
            onPress={() => {
              if (!on) setLocale(l.id);
            }}
            style={
              phone ? pressStyle([s.lang, on && s.langOn]) : hoverable([s.lang, on && s.langOn])
            }
          >
            <Txt font="press" size={phone ? M.press.label : 24} lh={1} color={on ? A.ink : A.text}>
              {l.id.toUpperCase()}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/* ───────────── Sosyal giriş ───────────── */

export function SocialRow({
  phone,
  compact,
  busy,
  onPick,
}: {
  phone: boolean;
  /** Dikey tuval (720 px): yazı biraz küçük, üç düğme sığsın. */
  compact?: boolean;
  busy: SocialProvider | null;
  onPick: (provider: SocialProvider) => void;
}) {
  const s = phone ? ps : ds;
  return (
    <View style={s.socialRow}>
      {SOCIAL_PROVIDERS.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={t('arcade.login.quick.withProvider', { provider: p.spoken })}
          aria-busy={busy === p.id}
          disabled={busy !== null}
          onPress={() => onPick(p.id)}
          style={phone ? pressStyle(s.social) : hoverable(s.social)}
        >
          <SocialIcon provider={p.id} color={A.text} size={phone ? 16 : compact ? 26 : 30} />
          <Txt
            font="press"
            size={phone ? M.press.tiny : compact ? 20 : 22}
            lh={1}
            color={A.text}
            numberOfLines={1}
          >
            {busy === p.id ? '…' : p.name}
          </Txt>
        </Pressable>
      ))}
    </View>
  );
}

/** "──── YA DA ŞUNUNLA GİR ────" ayıracı. */
/** Bilgi satırı (notice) varsa etiketin yerinde kırmızı görünür: kart yüksekliği değişmez. */
export function OrDivider({
  phone,
  label,
  notice,
}: {
  phone: boolean;
  label: string;
  notice?: string | null;
}) {
  const s = phone ? ps : ds;
  return (
    <View style={s.orRow} aria-hidden={!notice}>
      <View style={s.orLine} />
      <Txt
        {...(phone ? { size: M.vt.body } : { size: 28 })}
        lh={1}
        color={notice ? A.red : A.muted}
        numberOfLines={1}
        role={notice ? 'alert' : undefined}
      >
        {notice ?? label}
      </Txt>
      <View style={s.orLine} />
    </View>
  );
}

/* ───────────── Stiller: masaüstü (tuval pikseli) ───────────── */

const ds = themed(() =>
  StyleSheet.create({
    picker: { alignItems: 'center', gap: 18 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 20 },
    arrow: {
      width: 72,
      height: 96,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: 4,
      borderColor: A.line,
      boxShadow: `6px 6px 0px ${A.bgDeep}`,
    } as object,
    frame: {
      borderWidth: 6,
      borderColor: A.yellow,
      boxShadow: `0px 0px 0px 6px ${A.frameOuter}, 10px 10px 0px 6px ${A.bgDeep}`,
    } as object,
    swatches: { flexDirection: 'row', alignItems: 'center', gap: 20 },
    swatchRow: { flexDirection: 'row', gap: 10 },
    swatch: { width: 40, height: 40, borderWidth: 4, borderColor: A.bgDeep },
    swatchOn: {
      borderColor: A.yellow,
      transform: [{ translateY: -4 }],
      boxShadow: `0px 4px 0px ${A.bgDeep}`,
    } as object,
    dice: {
      width: 64,
      height: 64,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: 4,
      borderColor: A.line,
      boxShadow: `5px 5px 0px ${A.bgDeep}`,
    } as object,
    pressed: { opacity: 0.7 },
    langRow: { flexDirection: 'row', gap: 10, alignSelf: 'stretch' },
    lang: {
      flex: 1,
      height: 60,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.input,
      borderWidth: 4,
      borderColor: A.line,
    },
    langOn: { backgroundColor: A.yellow, borderColor: A.yellowHi },
    socialRow: { flexDirection: 'row', gap: 14, alignSelf: 'stretch' },
    social: {
      flex: 1,
      height: 76,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      backgroundColor: A.panelSolid,
      borderWidth: 4,
      borderColor: A.line,
      boxShadow: `6px 6px 0px ${A.bgDeep}`,
    } as object,
    orRow: { flexDirection: 'row', alignItems: 'center', gap: 14, alignSelf: 'stretch' },
    orLine: { flex: 1, height: 3, backgroundColor: A.lineDim },
  }),
);

/* ───────────── Stiller: telefon (css pikseli) ───────────── */

const ps = themed(() =>
  StyleSheet.create({
    picker: { alignItems: 'center', gap: 10 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    arrow: {
      width: M.hit,
      height: 72,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: `3px 3px 0px ${A.bgDeep}`,
    } as object,
    frame: {
      borderWidth: M.border,
      borderColor: A.yellow,
      boxShadow: `0px 0px 0px 3px ${A.frameOuter}, 5px 5px 0px 3px ${A.bgDeep}`,
      // Kaydırma hareketi tarayıcı kaydırmasına gitmesin (yatay); dikey sayfa kaydırması serbest.
      touchAction: 'pan-y',
    } as object,
    swatches: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    swatchRow: { flexDirection: 'row', gap: 6 },
    swatch: { width: 32, height: 32, borderWidth: M.border, borderColor: A.bgDeep },
    swatchOn: {
      borderColor: A.yellow,
      transform: [{ translateY: -3 }],
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    } as object,
    dice: {
      width: 44,
      height: 44,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: `3px 3px 0px ${A.bgDeep}`,
    } as object,
    pressed: { opacity: 0.7, transform: [{ translateY: 1 }] },
    langRow: { flexDirection: 'row', gap: 6 },
    lang: {
      flex: 1,
      height: M.touch,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.line,
    },
    langOn: { backgroundColor: A.yellow, borderColor: A.yellowHi },
    socialRow: { flexDirection: 'row', gap: 8 },
    social: {
      flex: 1,
      minHeight: M.hit,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      // 360 px telefonda 'TWITTER' kesilmesin: simge-yazı arası ve iç boşluk dar.
      gap: 4,
      paddingHorizontal: 2,
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: `3px 3px 0px ${A.bgDeep}`,
    } as object,
    orRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    orLine: { flex: 1, height: 2, backgroundColor: A.lineDim },
  }),
);
