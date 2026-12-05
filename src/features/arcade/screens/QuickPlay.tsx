import { useEffect, useRef, useState } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { t } from '@/i18n';
import { AVATAR_COLORS, AVATAR_FIGURES, makeAvatar, parseAvatar } from '@/services/auth/identity';
import { useQuickPlayStore } from '@/store/quickPlayStore';

import { AVATAR_TINTS } from '../avatarArt';
import { PxModal } from '../chrome';
import { hoverable, PxButton, Txt, useLayout, useStageModal } from '../kit';
import { M, MButton, mirrorArrows, mPress, Sheet } from '../mobile';
import { PixelAvatar } from '../PixelAvatar';
import { DiceIcon, PencilIcon, SocialIcon, type SocialProvider } from '../quickPlayIcons';
import { A, themed, titleShadow } from '../theme';
import { isTypingTarget, useScreenKeys } from '../useScreenKeys';

/**
 * Hızlı oyun girişinin parçaları (gartic.io benzeri): kalem rozetli avatar ve avatar penceresi,
 * ad önerisi ve sosyal giriş satırı. Masaüstü tuval pikseli (phone=false) ve telefon css pikseli (phone=true) aynı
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

/* ───────────── Avatar düğmesi (kalem rozetli) ───────────── */

/**
 * Kartın üstündeki büyük avatar (gartic.io gibi): köşesinde kalem rozeti. Dokununca (Enter/Space)
 * avatar penceresi açılır: masaüstünde tuvalin ortasında piksel pencere, telefonda alttan pencere.
 * Pencere yalnızca açılınca kurulur (girişte ek iş yok).
 */
export function AvatarButton({ phone, size }: { phone: boolean; size: number }) {
  const avatar = useQuickPlayStore((s) => s.avatar);
  const showModal = useStageModal();
  const [sheet, setSheet] = useState(false);
  const button = useRef<View>(null);
  const s = phone ? ps : ds;
  const closeModal = () => {
    showModal(null);
    // Klavye kullanıcısı kaldığı yere dönsün.
    button.current?.focus?.();
  };
  const open = () => (phone ? setSheet(true) : showModal(<AvatarModal onClose={closeModal} />));
  return (
    <>
      <Pressable
        ref={button}
        accessibilityRole="button"
        accessibilityLabel={t('arcade.login.quick.editAvatar') + ': ' + avatarLabel(avatar)}
        onPress={open}
        style={phone ? pressStyle(s.avatarBtn) : hoverable(s.avatarBtn)}
      >
        <View style={s.frame}>
          <PixelAvatar avatar={avatar} size={size} />
        </View>
        <View style={s.badge} aria-hidden>
          <PencilIcon size={phone ? 22 : 40} />
        </View>
      </Pressable>
      {sheet ? <AvatarSheet onClose={() => setSheet(false)} /> : null}
    </>
  );
}

const pressStyle =
  (base: StyleProp<ViewStyle>) =>
  ({ pressed }: { pressed: boolean }) => [base, pressed && ps.pressed];

/** Masaüstü avatar penceresi: Esc kapatır, oklar ızgarada gezer (seçim hemen uygulanır). */
function AvatarModal({ onClose }: { onClose: () => void }) {
  const { portrait } = useLayout();
  const cols = portrait ? 4 : 6;
  const cells = useRef<(View | null)[]>([]);
  const setFigure = useQuickPlayStore((st) => st.setFigure);

  // Açılınca seçili avatara odaklan (klavyeyle hemen gezilebilsin).
  useEffect(() => {
    const { figure } = parseAvatar(useQuickPlayStore.getState().avatar);
    cells.current[AVATAR_FIGURES.indexOf(figure)]?.focus?.();
  }, []);

  useScreenKeys((e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (isTypingTarget(e)) return;
    const target = e.target as HTMLElement | null;
    // Radyo düğmelerinde Space de seçsin (tarayıcıda yalnızca Enter tetikliyor).
    if (e.key === ' ' && target?.getAttribute?.('role') === 'radio') {
      e.preventDefault();
      target.click();
      return;
    }
    const step = ARROW_STEP[e.key];
    if (!step) return;
    e.preventDefault();
    const n = AVATAR_FIGURES.length;
    const { figure } = parseAvatar(useQuickPlayStore.getState().avatar);
    const next =
      (AVATAR_FIGURES.indexOf(figure) +
        (step === 'up' ? -cols : step === 'down' ? cols : step) +
        n) %
      n;
    setFigure(AVATAR_FIGURES[next]!);
    cells.current[next]?.focus?.();
  });

  return (
    <PxModal title={t('arcade.login.quick.pickAvatar')} onClose={onClose} width={1040}>
      <AvatarChooser
        phone={false}
        cols={cols}
        cell={portrait ? 112 : 128}
        cellRef={(i, el) => {
          cells.current[i] = el;
        }}
      />
      <PxButton label={t('arcade.login.quick.done')} size={28} onPress={onClose} />
    </PxModal>
  );
}

const ARROW_STEP: Record<string, -1 | 1 | 'up' | 'down' | undefined> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: 'up',
  ArrowDown: 'down',
};

/** Telefon avatar penceresi: alttan açılır; ✕, arka plan, geri tuşu ya da TAMAM kapatır. */
function AvatarSheet({ onClose }: { onClose: () => void }) {
  const { width } = useWindowDimensions();
  return (
    <Sheet
      title={t('arcade.login.quick.pickAvatar')}
      onClose={onClose}
      footer={<MButton label={t('arcade.login.quick.done')} onPress={onClose} />}
    >
      <AvatarChooser phone cols={4} cell={width >= 360 ? 64 : 48} />
    </Sheet>
  );
}

/**
 * Pencerenin içi: 12 figür (seçili renkte) ızgarası, seçili figürün adı + zar, renk satırı.
 * Dokunulan figür/renk hemen seçilir (sarı çerçeve); seçim cihazda saklanır.
 */
function AvatarChooser({
  phone,
  cols,
  cell,
  cellRef,
}: {
  phone: boolean;
  cols: number;
  /** Avatar kenarı (px). */
  cell: number;
  cellRef?: (index: number, el: View | null) => void;
}) {
  const avatar = useQuickPlayStore((st) => st.avatar);
  const setFigure = useQuickPlayStore((st) => st.setFigure);
  const setColor = useQuickPlayStore((st) => st.setColor);
  const shuffle = useQuickPlayStore((st) => st.shuffle);
  const { figure, color } = parseAvatar(avatar);
  const s = phone ? ps : ds;
  const gap = phone ? 8 : 16;
  const box = cell + 2 * (phone ? M.border : 6);
  return (
    <View style={s.chooser}>
      <View
        style={[s.grid, { width: cols * box + (cols - 1) * gap, gap }]}
        role="radiogroup"
        aria-label={t('arcade.login.quick.avatar')}
      >
        {AVATAR_FIGURES.map((f, i) => {
          const on = f === figure;
          return (
            <Pressable
              key={f}
              ref={cellRef ? (el) => cellRef(i, el) : undefined}
              role="radio"
              aria-checked={on}
              accessibilityLabel={t(`arcade.login.quick.figures.${f}`)}
              onPress={() => setFigure(f)}
              style={
                phone ? pressStyle([s.cell, on && s.cellOn]) : hoverable([s.cell, on && s.cellOn])
              }
            >
              {({ hovered }: { hovered?: boolean }) => (
                <>
                  <PixelAvatar avatar={makeAvatar(f, color)} size={cell} />
                  {/* Masaüstü: fareyle üstüne gelince adı baloncukta (klavyede ad, alttaki satırda). */}
                  {!phone && hovered ? (
                    <View style={ds.tipWrap} pointerEvents="none">
                      <View style={ds.tip}>
                        <Txt font="press" size={18} color={A.panelSolid} numberOfLines={1}>
                          {t(`arcade.login.quick.figures.${f}`)}
                        </Txt>
                      </View>
                      <View style={ds.tipArrow} />
                    </View>
                  ) : null}
                </>
              )}
            </Pressable>
          );
        })}
      </View>
      <View style={s.nameRow}>
        <Txt
          {...(phone ? mPress(M.press.label) : { font: 'press' as const, size: 24 })}
          color={A.yellow}
          shadow={titleShadow(phone ? 1 : 2).textShadow}
          numberOfLines={1}
          accessibilityLiveRegion="polite"
          style={s.nameText}
        >
          {avatarLabel(avatar)}
        </Txt>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('arcade.login.quick.random')}
          onPress={shuffle}
          style={phone ? pressStyle(s.dice) : hoverable(s.dice)}
        >
          <DiceIcon size={phone ? 22 : 34} />
        </Pressable>
      </View>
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
    </View>
  );
}

/* ───────────── Ad önerisi ───────────── */

/** "Bu isim kullanımda" altında boşta bir ad: dokununca alana yazılır. */
export function NameSuggestion({
  phone,
  name,
  onPick,
}: {
  phone: boolean;
  name: string;
  onPick: (name: string) => void;
}) {
  const s = phone ? ps : ds;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('arcade.login.quick.useSuggestion', { name })}
      onPress={() => onPick(name)}
      style={phone ? pressStyle(s.suggest) : hoverable(s.suggest)}
    >
      {/* Tek paragraf: sağdan sola dillerde de "ÖNERİ: ad ▸" sırası tarayıcının yön kuralıyla doğru. */}
      <Txt
        size={phone ? M.vt.body : 28}
        lh={1.2}
        color={A.muted}
        numberOfLines={1}
        style={s.suggestName}
      >
        {t('arcade.login.quick.suggestion') + ' '}
        <Txt size={phone ? M.vt.big : 32} lh={1.2} color={A.cyan}>
          {name}
        </Txt>
        {' ' + mirrorArrows('▸')}
      </Txt>
    </Pressable>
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
    avatarBtn: { alignSelf: 'center' },
    frame: {
      borderWidth: 6,
      borderColor: A.yellow,
      boxShadow: `0px 0px 0px 6px ${A.frameOuter}, 10px 10px 0px 6px ${A.bgDeep}`,
    } as object,
    badge: {
      position: 'absolute',
      right: -22,
      bottom: -22,
      width: 72,
      height: 72,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: 4,
      borderColor: A.yellow,
      boxShadow: `5px 5px 0px ${A.bgDeep}`,
    } as object,
    chooser: { alignItems: 'center', gap: 22 },
    grid: { flexDirection: 'row', flexWrap: 'wrap' },
    cell: { borderWidth: 6, borderColor: A.line, backgroundColor: A.bgDeep },
    tipWrap: {
      position: 'absolute',
      bottom: '100%',
      left: -120,
      right: -120,
      marginBottom: 14,
      alignItems: 'center',
      zIndex: 30,
    } as object,
    tip: {
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: A.text,
      boxShadow: `0px 0px 0px 3px ${A.yellow}, 6px 6px 0px 3px ${A.bgDeep}`,
    } as object,
    tipArrow: {
      width: 0,
      height: 0,
      borderLeftWidth: 10,
      borderRightWidth: 10,
      borderTopWidth: 10,
      borderLeftColor: 'transparent',
      borderRightColor: 'transparent',
      borderTopColor: A.yellow,
      marginTop: 3,
    },
    cellOn: {
      borderColor: A.yellow,
      transform: [{ translateY: -4 }],
      boxShadow: `0px 0px 0px 4px ${A.frameOuter}, 6px 6px 0px 4px ${A.bgDeep}`,
    } as object,
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 20, alignSelf: 'stretch' },
    nameText: { flex: 1 },
    swatchRow: { flexDirection: 'row', gap: 14, alignSelf: 'stretch' },
    swatch: { flex: 1, height: 56, borderWidth: 4, borderColor: A.bgDeep },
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
    suggest: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      alignSelf: 'flex-start',
      maxWidth: '100%',
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderWidth: 4,
      borderColor: A.cyan,
      backgroundColor: A.input,
    } as object,
    suggestName: { flexShrink: 1 },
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
    avatarBtn: { alignSelf: 'center', minWidth: M.touch, minHeight: M.touch },
    frame: {
      borderWidth: M.border,
      borderColor: A.yellow,
      boxShadow: `0px 0px 0px 3px ${A.frameOuter}, 5px 5px 0px 3px ${A.bgDeep}`,
    } as object,
    badge: {
      position: 'absolute',
      right: -12,
      bottom: -12,
      width: 38,
      height: 38,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.yellow,
      boxShadow: `3px 3px 0px ${A.bgDeep}`,
    } as object,
    chooser: { alignItems: 'center', gap: 14 },
    grid: { flexDirection: 'row', flexWrap: 'wrap' },
    cell: { borderWidth: M.border, borderColor: A.line, backgroundColor: A.bgDeep },
    cellOn: {
      borderColor: A.yellow,
      transform: [{ translateY: -2 }],
      boxShadow: `0px 0px 0px 2px ${A.frameOuter}, 3px 3px 0px 2px ${A.bgDeep}`,
    } as object,
    nameRow: { flexDirection: 'row', alignItems: 'center', gap: 12, alignSelf: 'stretch' },
    nameText: { flex: 1 },
    swatchRow: { flexDirection: 'row', gap: 8, alignSelf: 'center' },
    swatch: { width: M.touch, height: M.touch, borderWidth: M.border, borderColor: A.bgDeep },
    swatchOn: {
      borderColor: A.yellow,
      transform: [{ translateY: -3 }],
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    } as object,
    dice: {
      width: M.touch,
      height: M.touch,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: `3px 3px 0px ${A.bgDeep}`,
    } as object,
    pressed: { opacity: 0.7, transform: [{ translateY: 1 }] },
    suggest: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      alignSelf: 'flex-start',
      maxWidth: '100%',
      minHeight: M.touch,
      paddingHorizontal: 10,
      borderWidth: M.border,
      borderColor: A.cyan,
      backgroundColor: A.input,
    } as object,
    suggestName: { flexShrink: 1 },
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
