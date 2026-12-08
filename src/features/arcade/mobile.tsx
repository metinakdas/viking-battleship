import { router, usePathname } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import {
  Animated,
  Easing,
  Keyboard,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type PressableProps,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useReducedMotion } from '@/features/game/hooks';
import { isRtl, LOCALES, percent, t } from '@/i18n';
import { playSound } from '@/services/sound';
import { useAuthStore } from '@/store/authStore';
import { useLocale, useSettingsStore } from '@/store/settingsStore';
import { useWallet } from '@/store/walletStore';

import { NightSeaBackground } from './NightSeaBackground';
import { CoinIcon, GearIcon, StageModalProvider, StageScaleProvider, Txt, useLayout } from './kit';
import {
  BackIcon,
  CHEVRON_ICON,
  CLOSE_ICON,
  PHONE_ICON,
  PixelIcon,
  SpeakerIcon,
  SunMoonIcon,
  TAB_ICONS,
} from './pixelIcons';
import { A, DIM, FONT, themed, titleShadow } from './theme';
import { useModalLayer } from './useScreenKeys';

/*
 * Telefon kabuğu. Telefon kipinde (useLayout().phone) tasarım tuvali yoktur: ekran gerçek css
 * pikseliyle çizilir, yükseklik esnektir, uzun içerik kayar. Yazı tipleri, palet (A), piksel
 * çerçeve ve gölgeler masaüstüyle aynı; yalnızca ölçüler telefona göre.
 */

/* ───────────── Ölçüler (css px) ───────────── */

export const M = {
  /** Press Start 2P: 8'in katlarında keskin. */
  press: { tiny: 8, label: 12, title: 16, hero: 24 },
  /** VT323 gövde yazısı. */
  vt: { small: 17, body: 20, big: 24 },
  /** Satır/düğme en az yüksekliği. */
  hit: 48,
  /** Simge düğmesi (dokunma hedefi). */
  touch: 44,
  /** Ekran kenar boşluğu. */
  pad: 16,
  gap: 12,
  /** Piksel çerçeve kalınlığı. */
  border: 3,
  appBar: 56,
  tabBar: 60,
} as const;

/**
 * Başlık gölgesi: Arapçada (sistem yazı tipi) çift piksel gölge harfleri bulanıklaştırır, tek ince
 * gölge. 12 px ve altındaki yazıda (üst çubuk başlığı) 1/2 px: masaüstü başlıklarındaki oran.
 */
export const mTitleShadow = (size: number = M.press.title) =>
  isRtl() ? `1px 1px 0px ${A.titleSh1}` : titleShadow(size <= M.press.label ? 1 : 2).textShadow;

/** Sert piksel gölge (telefon ölçüsü). */
export const mShadow = (d = 4) => `${d}px ${d}px 0px ${A.bgDeep}`;

/**
 * Press Start etiketi. Arapçada piksel yazı tipinde glif yok (sistem yazı tipi devralır, boşluklar
 * Press Start'ın geniş boşluğu olur): VT323 ile +8 px, okunur boy ve dar kelime aralığı.
 */
export function mPress(size: number): { font: 'press' | 'vt'; size: number } {
  return isRtl() ? { font: 'vt', size: size + 8 } : { font: 'press', size };
}

const ARABIC = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/;

/**
 * Press Start 2P'de her harf 1 em genişliğinde: verilen genişliğe sığan en büyük boyut.
 * Dar düğmelerde (ör. 3'lü seçim) uzun dillerin taşmaması için. Arapça metin piksel yazı tipiyle
 * çizilmez, ölçülmez; Arapça arayüzdeki Latin metin (ör. oyuncu adı) yine sığdırılır.
 */
export function fitPress(texts: readonly string[], width: number, max = 12, min = 8): number {
  if (width <= 0 || (isRtl() && texts.some((s) => ARABIC.test(s)))) return max;
  const len = Math.max(1, ...texts.map((s) => [...s].length));
  return Math.max(min, Math.min(max, Math.floor(width / len)));
}

/** Baştaki/sondaki simge (▶ ◀ ↻ ↺ ▸) kelimesinden ayrılıp tek başına satıra düşmesin. */
export function glueIcon(s: string): string {
  return s.replace(/^([^\p{L}\p{N}]) /u, '$1 ').replace(/ ([^\p{L}\p{N}])$/u, ' $1');
}

const MIRROR: Record<string, string> = { '▶': '◀', '◀': '▶', '▸': '◂', '◂': '▸' };

/** Sağdan solda "ileri" sola bakar: etiketlerdeki ok simgeleri aynalanır (geri oku gibi). */
export function mirrorArrows(s: string): string {
  return isRtl() ? s.replace(/[▶◀▸◂]/g, (c) => MIRROR[c] ?? c) : s;
}

/** Sağdan sola: web'de dir özniteliği, native'de Yoga direction. Satırlar kendiliğinden aynalanır. */
export function dirProps(): object {
  const rtl = isRtl();
  return Platform.OS === 'web'
    ? { dir: rtl ? 'rtl' : 'ltr' }
    : { style: { direction: rtl ? 'rtl' : 'ltr' } };
}

/* ───────────── Alt sekmeler ───────────── */

export type HubTab = 'lobby' | 'friends' | 'shop' | 'scores' | 'profile';

export const HUB_TABS: readonly { key: HubTab; href: string }[] = [
  { key: 'lobby', href: '/lobby' },
  { key: 'friends', href: '/friends' },
  { key: 'shop', href: '/shop' },
  { key: 'scores', href: '/scores' },
  { key: 'profile', href: '/profile' },
];

const tabLabel = (k: HubTab) =>
  k === 'lobby' ? t('arcade.mobile.play') : t(`arcade.menu.links.${k}`);

/**
 * Şu anki ekran bir hub sekmesi mi (telefon + girişli). Sekme çubuğu yalnızca bunlarda görünür;
 * oyun akışında (yerleştirme, savaş, eşleşme, bekleme, devret, oyun sonu) gizlidir.
 */
export function useHubTab(): HubTab | null {
  const path = usePathname();
  const signedIn = useAuthStore((s) => s.status === 'signedIn');
  const { phone } = useLayout();
  if (!phone || !signedIn) return null;
  return HUB_TABS.find((x) => x.href === path)?.key ?? null;
}

/** Sekmeye geç: sekmeler yığın oluşturmaz (geçmişte birikmez). */
export function goTab(key: HubTab): void {
  const href = HUB_TABS.find((x) => x.href.slice(1) === key)?.href ?? '/lobby';
  router.replace(href as '/lobby');
}

/* Klavye açık mı: web'de bir yazı alanı odakta mı (sekme çubuğu yazarken gizlenir). */
const typingSource = (() => {
  let typing = false;
  const subs = new Set<() => void>();
  const read = () => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const el = document.activeElement;
    const v = Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA'));
    if (v === typing) return;
    typing = v;
    subs.forEach((f) => f());
  };
  // focusout'ta odak henüz yeni alana geçmedi; bir sonraki turda oku (titreme olmasın).
  const later = () => setTimeout(read, 0);
  const setNative = (v: boolean) => {
    typing = v;
    subs.forEach((f) => f());
  };
  let off: (() => void) | null = null;
  return {
    subscribe(cb: () => void) {
      subs.add(cb);
      if (!off) {
        if (Platform.OS === 'web' && typeof document !== 'undefined') {
          document.addEventListener('focusin', read);
          document.addEventListener('focusout', later);
          off = () => {
            document.removeEventListener('focusin', read);
            document.removeEventListener('focusout', later);
          };
        } else {
          const a = Keyboard.addListener('keyboardDidShow', () => setNative(true));
          const b = Keyboard.addListener('keyboardDidHide', () => setNative(false));
          off = () => {
            a.remove();
            b.remove();
          };
        }
      }
      return () => {
        subs.delete(cb);
        if (subs.size === 0 && off) {
          off();
          off = null;
        }
      };
    },
    get: () => typing,
  };
})();

/** Ekran klavyesi açık (yazı alanı odakta). */
export function useTyping(): boolean {
  return useSyncExternalStore(typingSource.subscribe, typingSource.get, typingSource.get);
}

/** Alt sekme çubuğu: Oyna, Dostlar, Market, Rekorlar, Profil. Kök düzende bir kez çizilir. */
export function BottomTabBar() {
  const tab = useHubTab();
  const typing = useTyping();
  const insets = useSafeAreaInsets();
  if (!tab || typing) return null;
  const label = mPress(M.press.tiny);
  return (
    <View
      style={[styles.tabBar, { paddingBottom: insets.bottom }]}
      role="navigation"
      aria-label={t('arcade.mobile.tabs')}
      {...dirProps()}
    >
      {HUB_TABS.map(({ key }) => {
        const on = key === tab;
        const color = on ? A.text : A.muted;
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            aria-current={on ? 'page' : undefined}
            accessibilityLabel={tabLabel(key)}
            onPress={() => (on ? undefined : goTab(key))}
            style={({ pressed }) => [styles.tab, on && styles.tabOn, pressed && styles.tabPressed]}
          >
            <View style={[styles.tabMark, on && { backgroundColor: A.yellow }]} />
            <PixelIcon rows={TAB_ICONS[key]} color={color} width={22} height={22} />
            <Txt
              font={label.font}
              size={label.size}
              lh={1.3}
              color={color}
              align="center"
              numberOfLines={1}
            >
              {tabLabel(key)}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Sekme çubuğunun kapladığı alt boşluk (görünmüyorsa yalnızca ev çubuğu boşluğu). */
export function useBottomSpace(): number {
  const tab = useHubTab();
  const insets = useSafeAreaInsets();
  return tab ? M.tabBar + insets.bottom : insets.bottom;
}

/* ───────────── Ekran kabuğu ───────────── */

export type MScreenProps = {
  /** Üst çubuk başlığı. title, titleNode, onBack ve right'ın hiçbiri yoksa üst çubuk çizilmez. */
  title?: string;
  /** Başlık yerine özel içerik (ör. logo). */
  titleNode?: ReactNode;
  /** Geri düğmesi. Hub sekmelerinde (alt çubuk görünürken) kendiliğinden gizlenir. */
  onBack?: () => void;
  backLabel?: string;
  /** Üst çubuğun sağı: altın, ayarlar vb. */
  right?: ReactNode;
  /** Gece denizi karartması (DIM). */
  dim?: number;
  /** true (varsayılan): gövde kayar. false: gövde kalan alanı doldurur (savaş tahtası vb.). */
  scroll?: boolean;
  /** Gövdenin altında sabit duran alan (ör. ana düğme); sekme çubuğu/ev çubuğu üstünde. */
  footer?: ReactNode;
  children: ReactNode;
  /** Gövde kabının ek stili (kaydırmada contentContainerStyle). */
  contentStyle?: StyleProp<ViewStyle>;
  /** Giriş ekranı: denize dokununca top atılır. */
  onShipHit?: (points: number) => void;
  /** Gövdenin kenar boşluğu yok (tam genişlik tahta vb.). */
  bleed?: boolean;
  /** Klavye açıkken alt alan gizlenir (gövdedeki yazı alanını, ör. sohbeti örtmesin). */
  footerHidesOnKeyboard?: boolean;
};

/** Ekran klavyesi açık mı (web: görünür alan küçüldü mü; native: klavye olayları). */
function useKeyboardOpen(enabled: boolean): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    if (Platform.OS === 'web') {
      const vv = typeof window !== 'undefined' ? window.visualViewport : null;
      if (!vv) return;
      const check = () => setOpen(window.innerHeight - vv.height > 150);
      vv.addEventListener('resize', check);
      check();
      return () => vv.removeEventListener('resize', check);
    }
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [enabled]);
  return enabled && open;
}

/**
 * Telefon ekranı: tam ekran deniz + güvenli alan + üst çubuk + gövde (kayar) + isteğe bağlı alt
 * alan. Klavye açılınca yerleşim küçülmez; odaktaki alan görünür kalır (PhoneChrome).
 */
export function MScreen({
  title,
  titleNode,
  onBack,
  backLabel,
  right,
  dim = DIM.cover,
  scroll = true,
  children,
  contentStyle,
  onShipHit,
  bleed,
  footerHidesOnKeyboard,
  footer: footerProp,
}: MScreenProps) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen(!!footerHidesOnKeyboard && !!footerProp);
  const footer = keyboard ? undefined : footerProp;
  const tab = useHubTab();
  const bottom = useBottomSpace();
  const [modal, setModal] = useState<ReactNode | null>(null);
  const bar = title !== undefined || titleNode !== undefined || onBack || right;
  const pad = bleed ? null : styles.bodyPad;
  return (
    <View style={styles.root} {...dirProps()}>
      <StageScaleProvider value={1}>
        <StageModalProvider value={setModal}>
          <NightSeaBackground dim={dim} onShipHit={onShipHit} />
          {bar ? (
            <AppBar
              title={title}
              titleNode={titleNode}
              onBack={tab ? undefined : onBack}
              backLabel={backLabel}
              right={right}
            />
          ) : (
            <View style={{ height: insets.top }} />
          )}
          {scroll ? (
            <ScrollView
              style={styles.flex}
              contentContainerStyle={[
                pad,
                styles.bodyGap,
                { paddingBottom: (footer ? 0 : bottom) + M.pad },
                contentStyle,
              ]}
              keyboardShouldPersistTaps="handled"
              // RN-web bunu sürüklemede değil HER kaydırma olayında uygular: tarayıcı odaktaki
              // alanı görünür alana kaydırınca klavye kapanırdı. Yalnızca native.
              keyboardDismissMode={Platform.OS === 'web' ? 'none' : 'on-drag'}
            >
              {children}
            </ScrollView>
          ) : (
            <View
              style={[styles.flex, pad, { paddingBottom: footer ? 0 : bottom }, contentStyle]}
              pointerEvents="box-none"
            >
              {children}
            </View>
          )}
          {footer ? (
            <View style={[styles.footer, { paddingBottom: bottom + M.gap }]}>{footer}</View>
          ) : null}
          {modal}
        </StageModalProvider>
      </StageScaleProvider>
    </View>
  );
}

/** Üst çubuk: geri | başlık (taşarsa "…") | sağ düğmeler. Güvenli alanın (çentik) altında. */
export function AppBar({
  title,
  titleNode,
  onBack,
  backLabel,
  right,
}: {
  title?: string;
  titleNode?: ReactNode;
  onBack?: () => void;
  backLabel?: string;
  right?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.appBar, { paddingTop: insets.top }]} {...dirProps()}>
      <View style={styles.appBarRow}>
        {onBack ? (
          <MIconButton label={backLabel ?? t('arcade.nav.back')} onPress={onBack}>
            <BackIcon width={22} height={18} flip={isRtl()} />
          </MIconButton>
        ) : null}
        <View style={styles.appBarTitle}>
          {titleNode ?? (
            <Txt
              {...mPress(M.press.label)}
              color={A.yellow}
              shadow={mTitleShadow(M.press.label)}
              numberOfLines={1}
              accessibilityRole="header"
            >
              {title ?? ''}
            </Txt>
          )}
        </View>
        {right ? <View style={styles.appBarRight}>{right}</View> : null}
      </View>
    </View>
  );
}

/** Uygulama adı (üst çubukta logo yerine): sarı piksel yazı, kırmızı gölge. */
export function MBrand() {
  const [w, setW] = useState(0);
  const name = 'AMİRAL BATTI';
  // Dar telefonda (ör. 360 px) sağdaki düğmelere yer kalsın: 16 → 12 px.
  const size = w ? (w >= [...name].length * 16 + 6 ? 16 : 12) : 12;
  return (
    <View onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      <Txt
        font="press"
        size={size}
        color={A.yellow}
        shadow={mTitleShadow(size)}
        numberOfLines={1}
        accessibilityRole="header"
        // Ad Latin harfli: Arapçada da soldan sağa yazılır.
        style={{ writingDirection: 'ltr' }}
      >
        {name}
      </Txt>
    </View>
  );
}

/* ───────────── Düğmeler ve satırlar ───────────── */

/** 44×44 simge düğmesi (geri, ayarlar, kapat). */
export function MIconButton({
  onPress,
  label,
  children,
  style,
}: {
  onPress: () => void;
  label: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      onPressIn={() => {
        if (Platform.OS !== 'web') playSound('click');
      }}
      style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed, style]}
    >
      {children}
    </Pressable>
  );
}

export type MButtonProps = Omit<PressableProps, 'style' | 'children'> & {
  label?: string;
  variant?: 'primary' | 'secondary' | 'danger';
  /** Etiket boyutu (Press Start 2P). Varsayılan 12. */
  size?: number;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  /**
   * Etiket tek satıra sığacak kadar küçülür (en az 8). Yan yana iki düğmede (alt alan) uzun
   * dillerde düğmeler farklı yükseklikte olmasın diye.
   */
  fit?: boolean;
};

/**
 * Telefon arcade tuşu (en az 48 px). Birincil sarı + turuncu alt gölge, ikincil koyu zemin + mavi
 * çerçeve, danger kırmızı çerçeve. Basınca iner, gölge kaybolur. Pasif: düz renk (saydamlık yok).
 */
export function MButton({
  label,
  variant = 'primary',
  size = M.press.label,
  children,
  disabled,
  style,
  textStyle,
  fit,
  ...rest
}: MButtonProps) {
  const primary = variant === 'primary';
  const [w, setW] = useState(0);
  const text = label === undefined ? undefined : glueIcon(mirrorArrows(label));
  // İç genişlik: çerçeve (2×3) + yatay dolgu (2×14).
  const fs = fit && text ? fitPress([text], w - 2 * M.border - 28, size) : size;
  const font = mPress(fs);
  return (
    <Pressable
      accessibilityRole="button"
      aria-disabled={Boolean(disabled)}
      disabled={disabled}
      {...rest}
      onLayout={(e) => {
        if (fit) setW(e.nativeEvent.layout.width);
        rest.onLayout?.(e);
      }}
      onPressIn={(e) => {
        if (Platform.OS !== 'web') playSound('click');
        rest.onPressIn?.(e);
      }}
      style={({ pressed }) => [
        styles.btn,
        primary ? styles.btnPrimary : styles.btnSecondary,
        variant === 'danger' && { borderColor: A.red },
        pressed && !disabled && styles.btnPressed,
        disabled && styles.btnDisabled,
        style,
      ]}
    >
      {children ?? (
        <Txt
          font={font.font}
          size={font.size}
          lh={1.4}
          align="center"
          color={disabled ? A.faded : primary ? A.ink : variant === 'danger' ? A.red : A.text}
          style={textStyle}
        >
          {text}
        </Txt>
      )}
    </Pressable>
  );
}

/**
 * Seçenek grubu (radyo): 2–4 eşit düğme. Etiket boyutu kutuya sığacak kadar küçülür
 * (en az 8), kelime ortadan bölünmez.
 */
export function MSegment<T extends string | boolean>({
  label,
  options,
  value,
  onChange,
}: {
  /** Ekran okuyucu adı. */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  const [w, setW] = useState(0);
  const n = options.length;
  const inner = w ? (w - 8 * (n - 1)) / n - 2 * M.border - 8 : 0;
  const fs = mPress(
    fitPress(
      options.map((o) => o.label),
      inner,
    ),
  );
  return (
    <View
      style={styles.seg}
      role="radiogroup"
      aria-label={label}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={String(o.value)}
            role="radio"
            aria-checked={on}
            accessibilityLabel={o.label}
            onPress={() => onChange(o.value)}
            style={({ pressed }) => [styles.segOpt, on && styles.segOn, pressed && styles.pressed]}
          >
            <Txt
              font={fs.font}
              size={fs.size}
              lh={1.3}
              align="center"
              color={on ? A.ink : A.text}
              numberOfLines={1}
            >
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** Liste satırı (ayar, menü bağlantısı): başlık + isteğe bağlı alt yazı + sağda ok ya da öğe. */
export function MRow({
  title,
  subtitle,
  left,
  right,
  onPress,
  selected,
  chevron = Boolean(onPress),
  accessibilityLabel,
  role,
}: {
  title: string;
  subtitle?: string;
  left?: ReactNode;
  right?: ReactNode;
  onPress?: () => void;
  selected?: boolean;
  chevron?: boolean;
  accessibilityLabel?: string;
  /** Seçim listelerinde 'radio'. */
  role?: 'radio' | 'button';
}) {
  const body = (
    <>
      {left}
      <View style={styles.rowText}>
        <Txt {...mPress(M.press.label)} lh={1.4} color={selected ? A.ink : A.text}>
          {title}
        </Txt>
        {subtitle ? (
          <Txt size={M.vt.small} lh={1.05} color={selected ? A.ink : A.muted}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
      {right}
      {chevron ? (
        <PixelIcon
          rows={CHEVRON_ICON}
          color={selected ? A.ink : A.muted}
          width={10}
          height={14}
          flip={isRtl()}
        />
      ) : null}
    </>
  );
  if (!onPress) return <View style={[styles.row, selected && styles.rowOn]}>{body}</View>;
  return (
    <Pressable
      accessibilityRole={role === 'radio' ? undefined : 'button'}
      role={role === 'radio' ? 'radio' : undefined}
      aria-checked={role === 'radio' ? Boolean(selected) : undefined}
      accessibilityLabel={accessibilityLabel ?? title}
      onPress={onPress}
      style={({ pressed }) => [styles.row, selected && styles.rowOn, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

/** Telefon paneli: deniz üstünde krem/lacivert kutu, 3 px çerçeve, sert gölge. */
export function MPanel({
  style,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}) {
  return <View style={[styles.panel, style]}>{children}</View>;
}

/** Bölüm başlığı: sarı piksel yazı + gölge. */
export function MTitle({ children, size = M.press.title }: { children: string; size?: number }) {
  return (
    <Txt
      {...mPress(size)}
      lh={1.3}
      ls={1}
      color={A.yellow}
      shadow={mTitleShadow(size)}
      accessibilityRole="header"
    >
      {children}
    </Txt>
  );
}

/** Küçük etiket (form/ayar başlığı). */
export function MLabel({ children, color = A.muted }: { children: string; color?: string }) {
  return (
    <Txt {...mPress(M.press.label)} lh={1.4} color={color}>
      {children}
    </Txt>
  );
}

/* ───────────── Giriş alanı ───────────── */

export type MInputProps = Omit<TextInputProps, 'style'> & {
  ref?: Ref<TextInput>;
  /** Ekran okuyucu adı. */
  label: string;
  error?: string;
  style?: StyleProp<ViewStyle>;
};

/** Noktalı çizgi yerine tarayıcı odak çerçevesi kapalı (odak sarı kenarla gösterilir). */
const noOutline = { outlineStyle: 'none' } as unknown as TextStyle;

/**
 * Telefon terminal girişi: sarı ">" + VT323 22 px (iOS odakta yakınlaştırmasın diye ≥16).
 * Yerel imleç sarı; alanın tamamı dokunulabilir (48 px).
 */
export function MInput({ ref, label, error, style, onFocus, onBlur, ...rest }: MInputProps) {
  const [focused, setFocused] = useState(false);
  const rtl = isRtl();
  return (
    <View style={[{ gap: 6 }, style]}>
      <View
        style={[
          styles.input,
          focused && { borderColor: A.yellow },
          error ? { borderColor: A.red } : null,
        ]}
      >
        <Txt size={M.vt.big} lh={1} color={A.yellow} aria-hidden>
          {'>'}
        </Txt>
        <TextInput
          ref={ref}
          aria-label={label}
          placeholderTextColor={A.muted}
          selectionColor={A.yellow}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={[styles.inputText, { textAlign: rtl ? 'right' : 'left' }, noOutline]}
          {...rest}
        />
      </View>
      {error ? (
        <Txt size={M.vt.small} color={A.red} accessibilityLiveRegion="polite">
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

/* ───────────── Ses seviyesi kaydırıcısı ───────────── */

/**
 * Tek dokunma hedefi (44 px): dokunulan ya da sürüklenen noktaya göre %0–100 (10 adım).
 * Klavye: ◀ ▶ (web). Görünüm masaüstündeki 10 parçalı piksel çubuk.
 */
export function MSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const ref = useRef<View>(null);
  const box = useRef({ x: 0, w: 1 });
  const level = Math.round(value * 10);
  const rtl = isRtl();
  const fromX = (pageX: number) => {
    const f = (pageX - box.current.x) / Math.max(1, box.current.w);
    const frac = rtl ? 1 - f : f;
    onChange(Math.max(0, Math.min(10, Math.ceil(frac * 10))) / 10);
  };
  const measure = (then?: () => void) =>
    ref.current?.measureInWindow((x, _y, w) => {
      box.current = { x, w };
      then?.();
    });
  const web: object =
    Platform.OS === 'web'
      ? {
          tabIndex: 0,
          onKeyDown: (e: { key: string; preventDefault: () => void }) => {
            const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!d) return;
            e.preventDefault();
            onChange(Math.max(0, Math.min(10, level + (rtl ? -d : d))) / 10);
          },
        }
      : {};
  return (
    <View
      ref={ref}
      role="slider"
      aria-valuenow={level * 10}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={percent(level * 10)}
      accessibilityLabel={label}
      onLayout={() => measure()}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e) => {
        const x = e.nativeEvent.pageX;
        measure(() => fromX(x));
      }}
      onResponderMove={(e) => fromX(e.nativeEvent.pageX)}
      style={styles.slider}
      {...web}
    >
      {Array.from({ length: 10 }, (_, i) => (
        <View
          key={i}
          pointerEvents="none"
          style={[styles.sliderCell, { height: 12 + i * 3 }, i < level && styles.sliderOn]}
        />
      ))}
    </View>
  );
}

/* ───────────── Alt pencere (sheet) ───────────── */

/**
 * Telefonda pencereler alttan açılır: opak panel (arkadaki yazı görünmez) + kararmış arka plan.
 * full: tam ekran. Arka plana ya da ✕'e dokununca, Esc/geri tuşunda kapanır.
 */
export function Sheet({
  title,
  onClose,
  children,
  footer,
  full,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Kaymayan alt alan (ör. iki düğme). */
  footer?: ReactNode;
  full?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const { rotate } = useLayout();
  const still = useReducedMotion();
  // Esc'yi Modal (onRequestClose) ele alır; katman yalnızca arkadaki ekran kısayollarını durdurur.
  useModalLayer();
  const [anim] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still) return;
    Animated.timing(anim, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.quad),
      useNativeDriver: Platform.OS !== 'web',
    }).start();
  }, [anim, still]);
  // Telefon yan çevrilince uyarı ekranı üstte kalsın; pencere durumu üst bileşende korunur.
  if (rotate) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose}>
      <View style={styles.sheetRoot} {...dirProps()}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: anim }]}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={onClose}
            accessibilityLabel={t('common.close')}
          />
        </Animated.View>
        <Animated.View
          accessibilityViewIsModal
          aria-modal
          role="dialog"
          aria-label={title}
          style={[
            styles.sheet,
            full ? { flex: 1, marginTop: insets.top + 8 } : { maxHeight: '92%' },
            {
              paddingBottom: insets.bottom,
              transform: [
                { translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [48, 0] }) },
              ],
            },
          ]}
        >
          <View style={styles.sheetHead}>
            <View style={styles.flex}>
              <MTitle>{title}</MTitle>
            </View>
            <MIconButton label={t('common.close')} onPress={onClose}>
              <PixelIcon rows={CLOSE_ICON} color={A.text} width={16} height={16} />
            </MIconButton>
          </View>
          <ScrollView
            style={styles.sheetScroll}
            contentContainerStyle={styles.sheetBody}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
          {footer ? <View style={styles.sheetFoot}>{footer}</View> : null}
        </Animated.View>
      </View>
    </Modal>
  );
}

/** Evet/hayır (ör. teslim ol, oyundan çık). */
export function ConfirmSheet({
  title,
  message,
  confirm,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirm: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Sheet
      title={title}
      onClose={onCancel}
      footer={
        <>
          <MButton label={confirm} onPress={onConfirm} />
          <MButton label={t('arcade.confirm.cancel')} variant="secondary" onPress={onCancel} />
        </>
      }
    >
      <Txt size={M.vt.body} color={A.textSoft}>
        {message}
      </Txt>
    </Sheet>
  );
}

/** Dil seçimi: otomatik (tarayıcı) + 6 dil. Seçim hemen uygulanır. */
export function LangSheet({ onClose }: { onClose: () => void }) {
  const current = useLocale();
  const chosen = useSettingsStore((s) => s.locale);
  const setLocale = useSettingsStore((s) => s.setLocale);
  return (
    <Sheet title={t('arcade.lang.title')} onClose={onClose}>
      <View style={{ gap: 8 }} role="radiogroup" aria-label={t('arcade.lang.title')}>
        {[{ id: null, name: t('arcade.lang.auto') }, ...LOCALES].map((l) => (
          <LangOption
            key={l.id ?? 'auto'}
            name={l.name}
            code={(l.id ?? current).toUpperCase()}
            on={chosen === l.id}
            onPress={() => {
              onClose();
              setLocale(l.id);
            }}
          />
        ))}
      </View>
    </Sheet>
  );
}

function LangOption({
  name,
  code,
  on,
  onPress,
  style,
}: {
  name: string;
  code: string;
  on: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      role="radio"
      aria-checked={on}
      accessibilityLabel={name}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        styles.optionRow,
        on && styles.segOn,
        pressed && styles.pressed,
        style,
      ]}
    >
      <Txt
        size={M.vt.body}
        lh={1}
        color={on ? A.ink : A.text}
        numberOfLines={1}
        style={styles.flex}
      >
        {name}
      </Txt>
      <Txt font="press" size={M.press.label} color={on ? A.ink : A.muted}>
        {code}
      </Txt>
    </Pressable>
  );
}

/** Telefon ayarları: dil, tema, müzik, efektler, hareketi azalt, varsayılana döndür. */
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const s = useSettingsStore();
  const current = useLocale();
  // İki adım: ilk dokunuş sorar, ikincisi sıfırlar (yanlışlıkla silinmesin).
  const [confirmReset, setConfirmReset] = useState(false);
  return (
    <Sheet
      title={t('arcade.settings.title')}
      onClose={onClose}
      footer={
        <>
          <MButton
            label={confirmReset ? t('arcade.settings.resetConfirm') : t('arcade.settings.reset')}
            variant={confirmReset ? 'danger' : 'secondary'}
            onPress={() => {
              if (!confirmReset) return setConfirmReset(true);
              setConfirmReset(false);
              s.resetDefaults();
            }}
          />
          <MButton label={t('arcade.settings.close')} variant="secondary" onPress={onClose} />
        </>
      }
    >
      <View style={styles.field}>
        <MLabel>{t('arcade.lang.title')}</MLabel>
        <View style={styles.langGrid} role="radiogroup" aria-label={t('arcade.lang.title')}>
          {[{ id: null, name: t('arcade.lang.auto') }, ...LOCALES].map((l) => (
            <LangOption
              key={l.id ?? 'auto'}
              name={l.name}
              code={(l.id ?? current).toUpperCase()}
              on={s.locale === l.id}
              onPress={() => s.setLocale(l.id)}
              style={l.id ? styles.langCell : styles.langAuto}
            />
          ))}
        </View>
      </View>
      <View style={styles.field}>
        <MLabel>{t('arcade.settings.theme')}</MLabel>
        <MSegment
          label={t('arcade.settings.theme')}
          value={s.theme}
          onChange={s.setTheme}
          options={[
            { value: 'night', label: t('arcade.settings.night') },
            { value: 'day', label: t('arcade.settings.day') },
          ]}
        />
      </View>
      <VolumeField
        label={t('arcade.settings.music')}
        value={s.musicVolume}
        onChange={s.setMusicVolume}
      />
      <VolumeField label={t('arcade.settings.sfx')} value={s.sfxVolume} onChange={s.setSfxVolume} />
      <View style={styles.field}>
        <MLabel>{t('arcade.settings.motion')}</MLabel>
        <MSegment
          label={t('arcade.settings.motion')}
          value={s.reduceMotion}
          onChange={s.setReduceMotion}
          options={[
            { value: true, label: t('arcade.settings.on') },
            { value: false, label: t('arcade.settings.off') },
          ]}
        />
      </View>
    </Sheet>
  );
}

/** Ses: başlık + yüzde; hoparlör (sessiz / geri aç) + kaydırıcı. */
function VolumeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const [last, setLast] = useState(value > 0 ? value : 0.6);
  return (
    <View style={styles.field}>
      <View style={styles.fieldHead}>
        <MLabel>{label}</MLabel>
        <Txt font="press" size={M.press.label} color={value > 0 ? A.text : A.muted}>
          {percent(Math.round(value * 10) * 10)}
        </Txt>
      </View>
      <View style={styles.volRow}>
        <Pressable
          role="switch"
          aria-checked={value > 0}
          accessibilityLabel={label}
          onPress={() => {
            if (value > 0) {
              setLast(value);
              onChange(0);
            } else onChange(last);
          }}
          style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
        >
          <SpeakerIcon on={value > 0} size={24} />
        </Pressable>
        <MSlider label={label} value={value} onChange={onChange} />
      </View>
    </View>
  );
}

/* ───────────── Hazır üst çubuk öğeleri ───────────── */

/** Ayarlar dişlisi: telefon ayarları penceresini açar. */
export function MGearButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <MIconButton label={t('common.settings')} onPress={() => setOpen(true)}>
        <GearIcon size={22} />
      </MIconButton>
      {open ? <SettingsSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Dil düğmesi ("TR"): dil penceresini açar. */
export function MLangButton() {
  const [open, setOpen] = useState(false);
  const current = useLocale();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        // Görünen kod ("TR") etiketin başında: sesli komutla "TR" denince de bulunur.
        accessibilityLabel={
          current.toUpperCase() +
          ' · ' +
          t('arcade.lang.title') +
          ': ' +
          (LOCALES.find((l) => l.id === current)?.name ?? '')
        }
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.iconBtn, styles.langBtn, pressed && styles.pressed]}
      >
        <Txt font="press" size={M.press.label} color={A.text}>
          {current.toUpperCase()}
        </Txt>
      </Pressable>
      {open ? <LangSheet onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Gece/gündüz tek dokunuşla. */
export function MThemeButton() {
  const theme = useSettingsStore((s) => s.theme);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const day = theme === 'day';
  return (
    <MIconButton
      label={
        t('arcade.settings.theme') +
        ': ' +
        (day ? t('arcade.settings.day') : t('arcade.settings.night'))
      }
      onPress={() => setTheme(day ? 'night' : 'day')}
    >
      <SunMoonIcon day={day} size={22} />
    </MIconButton>
  );
}

/** Kese: altın bakiyesi; dokununca market sekmesi. */
export function MCoinChip() {
  const { gold } = useWallet();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('arcade.shop.title') + ': ' + gold}
      onPress={() => goTab('shop')}
      style={({ pressed }) => [styles.coinChip, pressed && styles.pressed]}
    >
      <CoinIcon size={18} />
      <Txt font="press" size={M.press.label} color={A.yellow} shadow={'2px 2px 0px ' + A.bgDeep}>
        {String(gold)}
      </Txt>
    </Pressable>
  );
}

/* ───────────── Kök: sekme çubuğu + yan çevirme uyarısı ───────────── */

/** "Telefonu dik tut": telefon yan tutulunca tüm ekranı kaplar (oyun durumu altta korunur). */
export function RotateOverlay() {
  const still = useReducedMotion();
  // Hareketi azalt açıkken telefon dik durur (dönme animasyonu yok).
  const [turn] = useState(() => new Animated.Value(still ? 1 : 0));
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(turn, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.quad),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.delay(900),
        Animated.timing(turn, { toValue: 0, duration: 0, useNativeDriver: Platform.OS !== 'web' }),
        Animated.delay(400),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [turn, still]);
  return (
    <View
      style={styles.rotate}
      accessibilityViewIsModal
      aria-modal
      role="alertdialog"
      aria-label={t('arcade.mobile.rotateTitle')}
      {...dirProps()}
    >
      <NightSeaBackground dim={DIM.game} />
      <MPanel style={styles.rotateBox}>
        <Animated.View
          style={{
            transform: [
              {
                rotate: turn.interpolate({ inputRange: [0, 1], outputRange: ['-90deg', '0deg'] }),
              },
            ],
          }}
        >
          <PixelIcon rows={PHONE_ICON} color={A.yellow} width={44} height={60} />
        </Animated.View>
        <MTitle>{t('arcade.mobile.rotateTitle')}</MTitle>
        <Txt size={M.vt.body} align="center" color={A.textSoft}>
          {t('arcade.mobile.rotateText')}
        </Txt>
      </MPanel>
    </View>
  );
}

/**
 * Kök düzende bir kez: telefon kipinde alt sekme çubuğu ve yan çevirme uyarısı. Ayrıca pencere
 * klavye yüzünden küçülürse odaktaki alanı görünür alana kaydırır.
 */
export function PhoneChrome() {
  const { phone, rotate } = useLayout();
  useEffect(() => {
    if (!phone || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onResize = () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) return;
      requestAnimationFrame(() => el.scrollIntoView({ block: 'center' }));
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [phone]);
  if (!phone) return null;
  return (
    <>
      <BottomTabBar />
      {rotate ? <RotateOverlay /> : null}
    </>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    flex: { flex: 1 },
    root: {
      flex: 1,
      backgroundColor: A.bg,
      overflow: 'hidden',
      // Web: oyun yüzeyinde iki parmakla yakınlaştırma ve uzun basma menüsü yok.
      ...(Platform.OS === 'web'
        ? ({ touchAction: 'pan-x pan-y', userSelect: 'none' } as object)
        : null),
    },
    bodyPad: { paddingHorizontal: M.pad, paddingTop: M.pad },
    bodyGap: { gap: M.gap + 4 },
    footer: {
      paddingHorizontal: M.pad,
      paddingTop: M.gap,
      gap: 10,
    },
    appBar: {
      backgroundColor: A.panelSolid,
      borderBottomWidth: M.border,
      borderColor: A.line,
      boxShadow: `0px 4px 0px ${A.bgDeep}`,
      zIndex: 5,
    },
    appBarRow: {
      height: M.appBar,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
    },
    appBarTitle: { flex: 1, minWidth: 0, paddingHorizontal: 4 },
    appBarRight: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 },
    iconBtn: {
      width: M.touch,
      height: M.touch,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    },
    langBtn: { width: undefined, minWidth: M.touch, paddingHorizontal: 8 },
    pressed: { transform: [{ translateY: 2 }], boxShadow: 'none', borderColor: A.yellow },
    coinChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: M.touch,
      paddingHorizontal: 10,
      borderWidth: M.border,
      borderColor: A.yellow,
      backgroundColor: A.input,
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    },
    tabBar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      backgroundColor: A.panelSolid,
      borderTopWidth: M.border,
      borderColor: A.line,
      boxShadow: `0px -4px 0px ${A.bgDeep}`,
      zIndex: 40,
    },
    tab: {
      flex: 1,
      height: M.tabBar - M.border,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      paddingHorizontal: 2,
    },
    tabOn: { backgroundColor: A.slot },
    tabPressed: { backgroundColor: A.slot, transform: [{ translateY: 1 }] },
    tabMark: { position: 'absolute', top: 0, left: 10, right: 10, height: 4 },
    btn: {
      minHeight: M.hit,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderWidth: M.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    btnPrimary: {
      minHeight: 54,
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 5px 0px ${A.orangeSh}, 0px 8px 0px ${A.bgDeep}`,
      marginBottom: 8,
    },
    btnSecondary: {
      backgroundColor: A.input,
      borderColor: A.line,
      boxShadow: `0px 4px 0px ${A.bgDeep}`,
      marginBottom: 4,
    },
    btnPressed: { transform: [{ translateY: 4 }], boxShadow: 'none' },
    btnDisabled: { backgroundColor: A.slot, borderColor: A.lineDim, boxShadow: 'none' },
    seg: { flexDirection: 'row', gap: 8 },
    segOpt: {
      flex: 1,
      minHeight: M.hit,
      paddingHorizontal: 4,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    segOn: {
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 4px 0px ${A.orangeSh}`,
    },
    row: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    rowOn: {
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 4px 0px ${A.orangeSh}`,
    },
    rowText: { flex: 1, minWidth: 0, gap: 4 },
    panel: {
      backgroundColor: A.panel,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: mShadow(),
      padding: M.pad,
      gap: M.gap,
    },
    input: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: M.hit + 4,
      paddingHorizontal: 12,
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.line,
    },
    inputText: {
      flex: 1,
      minWidth: 0,
      alignSelf: 'stretch',
      fontFamily: FONT.vt,
      fontSize: 22,
      color: A.text,
      backgroundColor: 'transparent',
      outlineWidth: 0,
      paddingVertical: 0,
    },
    slider: {
      flex: 1,
      height: M.touch,
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: 4,
      paddingBottom: 4,
      ...(Platform.OS === 'web' ? ({ touchAction: 'none', cursor: 'pointer' } as object) : null),
    },
    sliderCell: { flex: 1, backgroundColor: A.input, borderWidth: 2, borderColor: A.lineDim },
    sliderOn: { backgroundColor: A.yellow, borderColor: A.orangeSh },
    volRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    field: { gap: 10 },
    fieldHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    option: {
      minHeight: M.hit,
      paddingHorizontal: 12,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
      justifyContent: 'center',
    },
    optionRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    langGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    langCell: { width: '48.5%', flexGrow: 1, flexBasis: '45%' },
    langAuto: { width: '100%' },
    sheetRoot: { flex: 1, justifyContent: 'flex-end' },
    backdrop: { backgroundColor: 'rgba(3,3,12,0.72)' },
    sheet: {
      backgroundColor: A.panelSolid,
      borderTopWidth: M.border,
      borderColor: A.line,
      boxShadow: `0px -4px 0px ${A.bgDeep}`,
    },
    sheetHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: M.pad,
      paddingTop: 12,
      paddingBottom: 12,
      borderBottomWidth: 2,
      borderColor: A.lineDim,
    },
    sheetScroll: { flexGrow: 0, flexShrink: 1 },
    sheetBody: { padding: M.pad, gap: 18 },
    sheetFoot: {
      paddingHorizontal: M.pad,
      paddingTop: 12,
      paddingBottom: 8,
      gap: 10,
      borderTopWidth: 2,
      borderColor: A.lineDim,
    },
    rotate: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
      zIndex: 1000,
      backgroundColor: A.bg,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    rotateBox: { alignItems: 'center', gap: 16, maxWidth: 560, backgroundColor: A.panelSolid },
  }),
);
