import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';

import {
  COIN_PACKS,
  ECONOMY,
  itemsOf,
  type CoinPack,
  type CosmeticItem,
  type CosmeticKind,
} from '@/features/shop/catalog';
import { t, type TranslationKey } from '@/i18n';
import { isOwned, useWallet, useWalletStore } from '@/store/walletStore';

import type { GridCell, GridConfig, GridShip } from '../canvas/pixelGrid';
import { CoinChip, GameHeader } from '../chrome';
import { GridInFlow } from '../GridBoard';
import { CoinIcon, hoverable, Panel, PxButton, Stage, Txt, useLayout } from '../kit';
import { M, MButton, MGearButton, MPanel, MScreen, fitPress, mShadow } from '../mobile';
import { PixelGrid } from '../PixelGrid';
import { A, DIM, themed, titleShadow } from '../theme';

type Tab = 'gold' | CosmeticKind;
const TABS: readonly Tab[] = ['gold', 'ship', 'ball', 'flame', 'map'];

const itemName = (id: string) => t(('arcade.items.' + id) as TranslationKey);

/**
 * Market: altın paketleri (demo) ve altınla alınan kozmetikler. Her ürün canlı önizlemeli:
 * gemi boyası, uçan gülle, patlama ateşi, deniz (harita).
 */
export function ShopScreen({
  initialTab = 'ship',
  need,
  onBack,
}: {
  initialTab?: Tab;
  /** "room": oda kurmaya altın yetmedi, buraya yönlendirildi. */
  need?: 'room';
  onBack: () => void;
}) {
  const { portrait, phone } = useLayout();
  const { width: winW } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>(need ? 'gold' : initialTab);
  const [toast, setToast] = useState<{ text: string; good: boolean } | null>(
    need === 'room'
      ? { text: t('arcade.shop.needRoom', { cost: ECONOMY.roomCost }), good: false }
      : null,
  );
  const wallet = useWallet();
  const buyItem = useWalletStore((s) => s.buyItem);
  const equip = useWalletStore((s) => s.equip);
  const buyPack = useWalletStore((s) => s.buyPack);

  const onItem = (item: CosmeticItem) => {
    if (!wallet.playerId) return;
    if (isOwned(wallet, item.id)) {
      equip(wallet.playerId, item.id);
      return;
    }
    const r = buyItem(wallet.playerId, item.id);
    if (r === 'poor') setToast({ text: t('arcade.shop.poor'), good: false });
    else if (r === 'ok') {
      equip(wallet.playerId, item.id);
      setToast({ text: '✓ ' + itemName(item.id), good: true });
    }
  };
  const onPack = (p: CoinPack) => {
    if (!wallet.playerId) return;
    buyPack(wallet.playerId, p.id);
    setToast({ text: t('arcade.shop.bought', { n: p.gold }), good: true });
  };

  // Telefon: mobil uygulama düzeni (kategori şeridi + iki sütunlu kart ızgarası).
  if (phone) {
    const pickTab = (k: Tab) => {
      setTab(k);
      setToast(null);
    };
    return (
      <MScreen
        title={t('arcade.shop.title')}
        onBack={onBack}
        right={
          // Diğer hub sekmeleriyle aynı üst çubuk: kese + ayarlar.
          <>
            <BalanceChip gold={wallet.gold} />
            <MGearButton />
          </>
        }
        dim={DIM.game}
      >
        <CategoryStrip tab={tab} onPick={pickTab} />
        {toast ? (
          <View
            style={[ps.toast, { borderColor: toast.good ? GOOD : A.red }]}
            role="status"
            aria-live="polite"
          >
            <Txt font="press" size={M.press.label} lh={1.5} color={toast.good ? GOOD : A.red}>
              {toast.text}
            </Txt>
          </View>
        ) : null}
        {tab === 'gold' ? (
          <>
            <View style={ps.demo}>
              <Txt font="press" size={M.press.tiny} lh={1.6} color={A.cyan} align="center">
                {t('arcade.shop.demo')}
              </Txt>
            </View>
            {COIN_PACKS.map((p) => (
              <PackCardPhone key={p.id} pack={p} onBuy={() => onPack(p)} />
            ))}
          </>
        ) : (
          <ItemGridPhone
            items={itemsOf(tab)}
            width={winW}
            owned={(id) => isOwned(wallet, id)}
            equipped={(item) => wallet.equipped[item.kind] === item.id}
            gold={wallet.gold}
            onItem={onItem}
          />
        )}
        <MPanel>
          <Txt size={M.vt.body} lh={1.15} color={A.textSoft}>
            {t('arcade.shop.earn')}
          </Txt>
        </MPanel>
      </MScreen>
    );
  }

  const tabs = (
    <View style={portrait ? styles.tabsP : styles.tabs} role="tablist">
      {TABS.map((k) => (
        <Pressable
          key={k}
          role="tab"
          aria-selected={tab === k}
          onPress={() => {
            setTab(k);
            setToast(null);
          }}
          style={hoverable([styles.tab, portrait && styles.tabP, tab === k && styles.tabOn])}
        >
          {k === 'gold' ? <CoinIcon size={portrait ? 22 : 26} /> : null}
          <Txt font="press" size={24} color={tab === k ? A.ink : A.text} numberOfLines={1}>
            {t(('arcade.shop.tabs.' + k) as TranslationKey)}
          </Txt>
        </Pressable>
      ))}
    </View>
  );

  const cols = portrait ? 2 : 3;
  const preview = portrait ? 230 : 250;
  const cards =
    tab === 'gold'
      ? COIN_PACKS.map((p) => (
          <PackCard key={p.id} pack={p} onBuy={() => onPack(p)} portrait={portrait} />
        ))
      : itemsOf(tab).map((item) => (
          <ItemCard
            key={item.id}
            item={item}
            size={preview}
            owned={isOwned(wallet, item.id)}
            equipped={wallet.equipped[item.kind] === item.id}
            affordable={wallet.gold >= item.price}
            onPress={() => onItem(item)}
          />
        ));

  const toastView = toast ? (
    <View style={[styles.toast, { borderColor: toast.good ? '#1f9d55' : A.red }]} role="status">
      <Txt font="press" size={24} color={toast.good ? '#1f9d55' : A.red} numberOfLines={2}>
        {toast.text}
      </Txt>
    </View>
  ) : null;

  const width = (100 / cols - (portrait ? 2 : 1.6)).toFixed(1) + '%';
  const grid = (
    <View style={[styles.cards, { gap: portrait ? 14 : 24 }]}>
      {cards.map((c, i) => (
        <View key={i} style={{ width: width as `${number}%` }}>
          {c}
        </View>
      ))}
    </View>
  );

  return (
    <Stage dim={DIM.game}>
      <GameHeader onBack={onBack} right={<CoinChip />} />
      {portrait ? (
        <ScrollView style={styles.pScroll} contentContainerStyle={{ gap: 14, paddingBottom: 24 }}>
          {tabs}
          {toastView}
          {tab === 'gold' ? <DemoNote /> : null}
          {grid}
          <Txt size={26} color={A.muted}>
            {t('arcade.shop.earn')}
          </Txt>
        </ScrollView>
      ) : (
        <>
          <Panel style={styles.side}>
            <Txt
              font="press"
              size={32}
              color={A.yellow}
              shadow={titleShadow(3).textShadow}
              accessibilityRole="header"
            >
              {t('arcade.shop.title')}
            </Txt>
            {tabs}
            <View style={{ flex: 1 }} />
            <Txt size={28} color={A.muted}>
              {t('arcade.shop.earn')}
            </Txt>
          </Panel>
          <Panel style={styles.main}>
            {toastView}
            {tab === 'gold' ? <DemoNote /> : null}
            <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>{grid}</ScrollView>
          </Panel>
        </>
      )}
    </Stage>
  );
}

function DemoNote() {
  return (
    <View style={styles.demo}>
      <Txt font="press" size={24} color={A.cyan} align="center">
        {t('arcade.shop.demo')}
      </Txt>
    </View>
  );
}

/* ───────────── Ürün kartı + canlı önizleme ───────────── */

function ItemCard({
  item,
  size,
  owned,
  equipped,
  affordable,
  onPress,
}: {
  item: CosmeticItem;
  size: number;
  owned: boolean;
  equipped: boolean;
  affordable: boolean;
  onPress: () => void;
}) {
  const { portrait } = useLayout();
  return (
    <View style={[styles.card, equipped && styles.cardOn]}>
      <View style={styles.preview}>
        <ItemPreview item={item} size={size} />
      </View>
      <Txt font="press" size={24} align="center" numberOfLines={2} style={styles.cardName}>
        {itemName(item.id)}
      </Txt>
      {equipped ? (
        <PxButton
          label={t('arcade.shop.equipped')}
          variant="secondary"
          size={24}
          disabled
          style={styles.cardBtn}
        />
      ) : owned ? (
        <PxButton
          label={t('arcade.shop.equip')}
          variant="secondary"
          size={24}
          onPress={onPress}
          style={styles.cardBtn}
        />
      ) : (
        <PxButton
          accessibilityLabel={t('arcade.shop.buy') + ' · ' + item.price}
          onPress={onPress}
          style={[styles.cardBtn, !affordable && { opacity: 0.6 }]}
        >
          <View style={styles.priceRow}>
            {portrait ? null : (
              <Txt font="press" size={24} color={A.ink}>
                {t('arcade.shop.buy')}
              </Txt>
            )}
            <CoinIcon size={portrait ? 28 : 24} />
            <Txt font="press" size={portrait ? 28 : 24} color={A.ink}>
              {String(item.price)}
            </Txt>
          </View>
        </PxButton>
      )}
    </View>
  );
}

const SHIPS: GridShip[] = [
  [1, 2, 5, 0, '', 'galleon'],
  [1, 5, 4, 0, '', 'frigate'],
  [7, 1, 3, 1, '', 'brig'],
  [6, 8, 3, 0, '', 'corvette'],
  [8, 5, 2, 1, '', 'sloop'],
];
const SHOTS: GridCell[] = [
  [4, 4],
  [6, 2],
  [2, 7],
  [7, 6],
];

/** Kozmetiği gösteren küçük canlı ızgara. Gülle/alevde atışlar döngüyle tekrar eder. */
function ItemPreview({
  item,
  size,
  phone,
}: {
  item: CosmeticItem;
  size: number;
  /** Telefon: ince 3 px çerçeve, gölgesiz (kart zaten gölgeli); size ızgaranın kendisi. */
  phone?: boolean;
}) {
  const animated = item.kind === 'ball' || item.kind === 'flame';
  const [step, setStep] = useState(0);
  useEffect(() => {
    if (!animated) return;
    const id = setInterval(() => setStep((s) => (s + 1) % (SHOTS.length + 1)), 1100);
    return () => clearInterval(id);
  }, [animated]);

  let config: GridConfig;
  if (item.kind === 'ship') {
    config = { C: 12, ships: SHIPS, look: { ship: item.look ?? undefined } };
  } else if (item.kind === 'map') {
    config = {
      C: 12,
      ships: SHIPS.slice(0, 2),
      hit: [[3, 2]],
      miss: [
        [6, 6],
        [2, 8],
        [8, 3],
      ],
      look: { sea: item.look ?? undefined },
    };
  } else {
    config = {
      C: 12,
      hit: SHOTS.slice(0, step),
      miss: [[1, 1]],
      look:
        item.kind === 'ball' ? { ball: item.look ?? undefined } : { flame: item.look ?? undefined },
    };
  }
  if (phone) {
    return (
      <View style={ps.previewFrame} accessible accessibilityLabel={itemName(item.id)}>
        <PixelGrid {...config} size={size} />
      </View>
    );
  }
  return (
    <GridInFlow
      size={size}
      labels={false}
      frameColor={A.line}
      config={config}
      accessibilityLabel={itemName(item.id)}
    />
  );
}

/* ───────────── Altın paketi ───────────── */

function PackCard({
  pack,
  onBuy,
  portrait,
}: {
  pack: CoinPack;
  onBuy: () => void;
  portrait: boolean;
}) {
  const coins = pack.id === 'pouch' ? 3 : pack.id === 'chest' ? 6 : 10;
  return (
    <View style={styles.card}>
      <View style={[styles.preview, styles.packArt, { height: portrait ? 200 : 250 }]}>
        <View style={[styles.pile, pack.bonus ? styles.pileBelowBadge : null]}>
          {Array.from({ length: coins }, (_, i) => (
            <CoinIcon key={i} size={portrait ? 40 : 48} />
          ))}
        </View>
        {pack.bonus ? (
          <View style={styles.bonus}>
            <Txt font="press" size={24} color={A.ink}>
              {t('arcade.shop.bonus', { n: pack.bonus })}
            </Txt>
          </View>
        ) : null}
      </View>
      <View style={styles.priceRow}>
        <CoinIcon size={30} />
        <Txt font="press" size={32} color={A.yellow} shadow={'3px 3px 0px ' + A.bgDeep}>
          {String(pack.gold)}
        </Txt>
      </View>
      <Txt size={30} color={A.muted}>
        {t(('arcade.shop.packs.' + pack.id) as TranslationKey)}
      </Txt>
      {/* Etiket kartta tek satıra sığmaz: "SATIN AL" ve fiyat bilerek iki ayrı satırda. */}
      <PxButton
        accessibilityLabel={t('arcade.shop.buy') + ' · ' + pack.price}
        onPress={onBuy}
        style={styles.cardBtn}
      >
        <Txt font="press" size={24} align="center" color={A.ink}>
          {t('arcade.shop.buy')}
        </Txt>
        <Txt font="press" size={24} align="center" color={A.ink} style={styles.packPrice}>
          {pack.price}
        </Txt>
      </PxButton>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    // Yan panel: en uzun sekme adı ("CANNONBALLS") 24 px'te tek satıra sığsın.
    side: {
      position: 'absolute',
      left: 56,
      top: 164,
      width: 360,
      height: 880,
      paddingVertical: 28,
      paddingHorizontal: 24,
      gap: 20,
    },
    main: {
      position: 'absolute',
      left: 440,
      top: 164,
      width: 1424,
      height: 880,
      padding: 32,
      gap: 16,
    },
    pScroll: { position: 'absolute', left: 20, top: 118, width: 680, bottom: 0 },
    tabs: { gap: 10 },
    tabsP: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    tab: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 16,
      paddingHorizontal: 12,
      borderWidth: 4,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    tabP: { paddingVertical: 10, paddingHorizontal: 12 },
    tabOn: { backgroundColor: A.yellow, borderColor: A.yellowHi },
    cards: { flexDirection: 'row', flexWrap: 'wrap' },
    // Satırdaki kartlar aynı boyda: düğmeler hizalı kalır (ad iki satıra inse de).
    card: {
      flexGrow: 1,
      gap: 12,
      padding: 14,
      borderWidth: 4,
      borderColor: A.lineDim,
      backgroundColor: A.input,
      alignItems: 'center',
    },
    cardOn: { borderColor: A.yellow },
    preview: { alignItems: 'center', justifyContent: 'center', paddingBottom: 14 },
    cardBtn: { alignSelf: 'stretch' },
    cardName: { flexGrow: 1 },
    packPrice: { marginTop: 8 },
    priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
    packArt: { alignSelf: 'stretch', backgroundColor: A.slot },
    pile: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 4, width: 240 },
    pileBelowBadge: { marginTop: 52 },
    bonus: {
      position: 'absolute',
      top: 10,
      right: 10,
      backgroundColor: A.yellow,
      paddingVertical: 6,
      paddingHorizontal: 10,
      borderWidth: 3,
      borderColor: A.orangeSh,
    },
    toast: { borderWidth: 4, paddingVertical: 12, paddingHorizontal: 16, backgroundColor: A.input },
    demo: { borderWidth: 3, borderStyle: 'dashed', borderColor: A.cyan, paddingVertical: 10 },
  }),
);

/* ───────────── Telefon ───────────── */

/** Başarı yeşili (masaüstündeki bildirimle aynı). */
const GOOD = '#1f9d55';

/** Kese göstergesi: market sekmesindeyiz, dokunulmaz (MCoinChip gibi görünür). */
function BalanceChip({ gold }: { gold: number }) {
  return (
    <View style={ps.balance} accessible accessibilityLabel={t('arcade.shop.balance') + ': ' + gold}>
      <CoinIcon size={18} />
      <Txt font="press" size={M.press.label} color={A.yellow} shadow={'2px 2px 0px ' + A.bgDeep}>
        {String(gold)}
      </Txt>
    </View>
  );
}

/** Kategori şeridi: yatay kayan sekmeler (altın, gemiler, gülleler, alevler, haritalar). */
function CategoryStrip({ tab, onPick }: { tab: Tab; onPick: (k: Tab) => void }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={ps.strip}
      contentContainerStyle={ps.stripBody}
      role="tablist"
      aria-label={t('arcade.shop.title')}
    >
      {TABS.map((k) => {
        const on = tab === k;
        return (
          <Pressable
            key={k}
            role="tab"
            aria-selected={on}
            onPress={() => onPick(k)}
            style={({ pressed }) => [ps.chip, on && ps.chipOn, pressed && ps.pressed]}
          >
            {k === 'gold' ? <CoinIcon size={16} /> : null}
            <Txt font="press" size={M.press.label} lh={1.3} color={on ? A.ink : A.text}>
              {t(('arcade.shop.tabs.' + k) as TranslationKey)}
            </Txt>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** İki sütunlu kart ızgarası; kart genişliği ekran genişliğinden (css px). */
function ItemGridPhone({
  items,
  width,
  owned,
  equipped,
  gold,
  onItem,
}: {
  items: readonly CosmeticItem[];
  width: number;
  owned: (id: string) => boolean;
  equipped: (item: CosmeticItem) => boolean;
  gold: number;
  onItem: (item: CosmeticItem) => void;
}) {
  const cardW = Math.floor((width - 2 * M.pad - M.gap) / 2);
  // Kartın iç genişliği: 3 px çerçeve + 8 px iç boşluk iki yanda.
  const inner = cardW - 2 * M.border - 16;
  // Etiketler kartın düğmesine sığsın (ör. AUSGERÜSTET ✓): en uzun etikete göre küçülür.
  const btnSize = fitPress(
    [t('arcade.shop.equipped'), t('arcade.shop.equip')],
    inner - 2 * M.border - 12,
  );
  return (
    <View style={ps.grid}>
      {items.map((item) => (
        <ItemCardPhone
          key={item.id}
          item={item}
          width={cardW}
          inner={inner}
          btnSize={btnSize}
          owned={owned(item.id)}
          equipped={equipped(item)}
          affordable={gold >= item.price}
          onPress={() => onItem(item)}
        />
      ))}
    </View>
  );
}

function ItemCardPhone({
  item,
  width,
  inner,
  btnSize,
  owned,
  equipped,
  affordable,
  onPress,
}: {
  item: CosmeticItem;
  width: number;
  inner: number;
  btnSize: number;
  owned: boolean;
  equipped: boolean;
  affordable: boolean;
  onPress: () => void;
}) {
  const name = itemName(item.id);
  // Ad iki satıra kadar kayar; tek kelime kutudan genişse yazı küçülür (kelime bölünmez).
  const nameSize = fitPress(name.split(' '), inner);
  return (
    <View style={[ps.card, { width }, equipped && ps.cardOn]}>
      <View style={ps.preview}>
        {/* İnce çerçeve (3 px) iki yanda. */}
        <ItemPreview item={item} size={inner - 2 * M.border} phone />
      </View>
      <View style={ps.nameBox}>
        <Txt font="press" size={nameSize} lh={1.4} align="center" numberOfLines={2}>
          {name}
        </Txt>
      </View>
      {equipped ? (
        <View style={ps.equipped} accessible accessibilityLabel={t('arcade.shop.equipped')}>
          <Txt font="press" size={btnSize} lh={1.4} align="center" color={GOOD} numberOfLines={1}>
            {t('arcade.shop.equipped')}
          </Txt>
        </View>
      ) : owned ? (
        <MButton
          label={t('arcade.shop.equip')}
          variant="secondary"
          size={btnSize}
          onPress={onPress}
          style={ps.cardBtn}
        />
      ) : (
        <MButton
          accessibilityLabel={t('arcade.shop.buy') + ' · ' + name + ' · ' + item.price}
          variant={affordable ? 'primary' : 'secondary'}
          onPress={onPress}
          style={ps.cardBtn}
        >
          <View style={ps.priceRow}>
            <CoinIcon size={16} />
            <Txt font="press" size={M.press.label} color={affordable ? A.ink : A.text}>
              {String(item.price)}
            </Txt>
          </View>
        </MButton>
      )}
    </View>
  );
}

/** Altın paketi (tam genişlik): sol yığın, sağda miktar + ad + bonus, altta satın al. */
function PackCardPhone({ pack, onBuy }: { pack: CoinPack; onBuy: () => void }) {
  const coins = pack.id === 'pouch' ? 3 : pack.id === 'chest' ? 6 : 9;
  return (
    <View style={ps.pack}>
      <View style={ps.packTop}>
        <View style={ps.packArt} aria-hidden>
          <View style={ps.pile}>
            {Array.from({ length: coins }, (_, i) => (
              <CoinIcon key={i} size={22} />
            ))}
          </View>
        </View>
        <View style={ps.packText}>
          <View style={ps.priceRow}>
            <CoinIcon size={18} />
            <Txt font="press" size={M.press.title} color={A.yellow} shadow={mShadow(2)}>
              {String(pack.gold)}
            </Txt>
          </View>
          <Txt size={M.vt.body} lh={1} color={A.textSoft}>
            {t(('arcade.shop.packs.' + pack.id) as TranslationKey)}
          </Txt>
          {pack.bonus ? (
            <View style={ps.bonus}>
              <Txt font="press" size={M.press.tiny} lh={1.4} color={A.ink}>
                {t('arcade.shop.bonus', { n: pack.bonus })}
              </Txt>
            </View>
          ) : null}
        </View>
      </View>
      <MButton label={t('arcade.shop.buy') + ' · ' + pack.price} onPress={onBuy} />
    </View>
  );
}

const ps = themed(() =>
  StyleSheet.create({
    balance: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      height: M.touch,
      paddingHorizontal: 10,
      borderWidth: M.border,
      borderColor: A.yellow,
      backgroundColor: A.input,
    },
    strip: { marginHorizontal: -M.pad, flexGrow: 0 },
    stripBody: { paddingHorizontal: M.pad, gap: 8, paddingBottom: 4 },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: M.touch + 4,
      paddingHorizontal: 14,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.panelSolid,
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    },
    chipOn: {
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 3px 0px ${A.orangeSh}`,
    },
    pressed: { transform: [{ translateY: 2 }], boxShadow: 'none' },
    toast: {
      borderWidth: M.border,
      paddingVertical: 10,
      paddingHorizontal: 12,
      backgroundColor: A.panelSolid,
    },
    demo: {
      borderWidth: 2,
      borderStyle: 'dashed',
      borderColor: A.cyan,
      backgroundColor: A.panelSolid,
      paddingVertical: 10,
      paddingHorizontal: 8,
    },
    grid: { flexDirection: 'row', flexWrap: 'wrap', gap: M.gap },
    card: {
      gap: 8,
      padding: 8,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.panelSolid,
      boxShadow: mShadow(3),
      alignItems: 'stretch',
    },
    cardOn: { borderColor: A.yellow },
    preview: { alignItems: 'center', justifyContent: 'center' },
    previewFrame: { borderWidth: M.border, borderColor: A.line },
    nameBox: { minHeight: 34, justifyContent: 'center' },
    cardBtn: { marginBottom: 4, paddingHorizontal: 6 },
    equipped: {
      minHeight: M.hit,
      marginBottom: 4,
      paddingHorizontal: 6,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: M.border,
      borderColor: GOOD,
      backgroundColor: A.input,
    },
    priceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
    },
    pack: {
      gap: 12,
      padding: 12,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.panelSolid,
      boxShadow: mShadow(3),
    },
    packTop: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    packArt: {
      width: 96,
      height: 96,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.slot,
      borderWidth: M.border,
      borderColor: A.lineDim,
    },
    pile: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 3, width: 80 },
    packText: { flex: 1, minWidth: 0, gap: 8, alignItems: 'flex-start' },
    bonus: {
      backgroundColor: A.yellow,
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderWidth: 2,
      borderColor: A.orangeSh,
    },
  }),
);
