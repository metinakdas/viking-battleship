import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { hudScore, type GameRecord, type ScoreEntry } from '@/features/records/score';
import { FLEET } from '@/game';
import { isRtl, percent, t, upperLocale } from '@/i18n';

import type { GridConfig } from '../canvas/pixelGrid';
import { GameHeader } from '../chrome';
import { GridBoard, GridInFlow } from '../GridBoard';
import { PixelAvatar } from '../PixelAvatar';
import { PixelGrid } from '../PixelGrid';
import {
  Chip,
  Frame,
  Hud,
  Panel,
  PixelArtView,
  PxButton,
  Stage,
  Txt,
  useBlink,
  useLayout,
} from '../kit';
import {
  fitPress,
  M,
  MButton,
  MCoinChip,
  MGearButton,
  MBrand,
  mShadow,
  MPanel,
  MScreen,
  MTitle,
  mTitleShadow,
  useHubTab,
} from '../mobile';
import { A, DIM, titleShadow, themed } from '../theme';

const up = (s: string) => s.toLocaleUpperCase(upperLocale());
const ART = {
  galleon: 'galleon',
  frigate: 'frigate',
  corvette: 'corvette',
  brig: 'brig',
  sloop: 'sloop',
} as const;

/** Bilgi ekranlarının ortak çerçevesi: üst çubuk + "◀ GERİ" chip'i. */
export function InfoStage({
  children,
  onBack,
  dim = DIM.game,
}: {
  children: ReactNode;
  onBack: () => void;
  dim?: number;
}) {
  const { portrait } = useLayout();
  return (
    <Stage dim={dim}>
      <GameHeader right={<Chip label={t('arcade.info.back')} onPress={onBack} />} />
      {/* Mobil: paneller alt alta, kaydırılabilir. */}
      {portrait ? (
        <ScrollView style={styles.pScroll} contentContainerStyle={styles.pScrollBody}>
          {children}
        </ScrollView>
      ) : (
        children
      )}
    </Stage>
  );
}

export function Title({ children }: { children: string }) {
  const { portrait } = useLayout();
  return (
    <Txt
      font="press"
      size={portrait ? 32 : 40}
      ls={3}
      color={A.yellow}
      shadow={titleShadow(4).textShadow}
      accessibilityRole="header"
    >
      {children}
    </Txt>
  );
}

/* ───────────── Rekor tablosu ───────────── */

const rankColors = () => [A.yellow, A.cyan, A.pink];
const ordinal = (i: number) => `${i + 1}.`;

/** Arcade "HIGH SCORES": ilk 10, oyuncunun skorları vurgulu; yeni girdi yanıp söner. */
export function ScoresScreen({
  entries,
  highlightId,
  onBack,
}: {
  entries: readonly ScoreEntry[];
  /** Son oynanan oyunun kaydı (yanıp söner). */
  highlightId?: string;
  onBack: () => void;
}) {
  // Yalnızca yanıp sönecek bir kayıt varken sayar (yoksa ekran saniyede iki kez render olurdu).
  const blink = useBlink(450, Boolean(highlightId));
  const { portrait, phone } = useLayout();
  if (phone)
    return (
      <ScoresPhone entries={entries} highlightId={highlightId} onBack={onBack} blink={blink} />
    );
  const card = (
    <Frame color={A.text} shadow={18} style={[styles.scoreCard, portrait && styles.scoreCardP]}>
      <Title>{t('arcade.scores.title')}</Title>
      <View style={styles.scoreHead}>
        <Txt font="press" size={24} color={A.muted} style={styles.cRank}>
          {t('arcade.scores.rank')}
        </Txt>
        <Txt font="press" size={24} color={A.muted} style={[styles.cName, portrait && { flex: 1 }]}>
          {t('arcade.scores.name')}
        </Txt>
        {portrait ? null : (
          <Txt font="press" size={24} color={A.muted} style={styles.cMode}>
            {t('arcade.scores.mode')}
          </Txt>
        )}
        <Txt font="press" size={24} color={A.muted} align="right" style={styles.cScore}>
          {t('arcade.scores.score')}
        </Txt>
      </View>
      <View style={{ gap: 14 }} accessibilityRole="list">
        {entries.map((e, i) => {
          const mine = Boolean(e.record);
          const fresh = Boolean(highlightId) && e.record?.id === highlightId;
          const color = fresh && !blink ? A.bg : (rankColors()[i] ?? (mine ? A.text : A.textSoft));
          return (
            <View key={`${e.name}-${e.score}-${i}`} style={styles.scoreRow}>
              <Txt font="press" size={28} color={color} style={styles.cRank}>
                {ordinal(i)}
              </Txt>
              <Txt
                font="press"
                size={28}
                color={color}
                style={[styles.cName, portrait && { flex: 1 }]}
                numberOfLines={1}
              >
                {e.name}
              </Txt>
              {portrait ? null : (
                <Txt
                  size={32}
                  color={mine ? A.cyan : A.faded}
                  style={styles.cMode}
                  numberOfLines={1}
                >
                  {e.record ? modeShort(e.record) : t('arcade.scores.legend')}
                </Txt>
              )}
              <Txt font="press" size={28} color={color} align="right" style={styles.cScore}>
                {hudScore(e.score)}
              </Txt>
            </View>
          );
        })}
      </View>
      <Txt size={30} color={A.muted} align="center">
        {t('arcade.scores.hint')}
      </Txt>
    </Frame>
  );
  return (
    <InfoStage onBack={onBack} dim={DIM.cover}>
      {portrait ? card : <View style={styles.center}>{card}</View>}
    </InfoStage>
  );
}

function modeShort(r: GameRecord): string {
  const mode = t(`arcade.scores.modes.${r.mode}`);
  return `${mode} · ${r.won ? t('arcade.scores.win') : t('arcade.scores.loss')}`;
}

/* ───────────── Kaptan kartı ───────────── */

export type ProfileSummary = {
  played: number;
  won: number;
  shots: number;
  hits: number;
  best: number;
};

/** Oyuncu kartı: istatistikler + son seferler | hesap (misafir → hesaba dönüştür). */
/** Latin harfli ad sağdan solda baştan kırpılmasın: soldan yazılır, taşarsa sonu "…". */
const NAME_LTR = { writingDirection: 'ltr' } as const;

export function ProfileScreen({
  name,
  avatar,
  isGuest,
  email,
  summary,
  recent,
  account,
  onBack,
}: {
  name: string;
  /** Oyuncunun piksel avatarı ("captain:red"); yoksa arma. */
  avatar?: string;
  isGuest: boolean;
  email?: string | null;
  summary: ProfileSummary;
  recent: readonly GameRecord[];
  /** Sağ panelin alt kısmı: misafirde dönüştürme formu, hesapta çıkış. */
  account: ReactNode;
  onBack: () => void;
}) {
  const pct = percent(summary.shots === 0 ? 0 : (summary.hits / summary.shots) * 100);
  const { portrait, phone } = useLayout();
  if (phone)
    return (
      <ProfilePhone
        name={name}
        avatar={avatar}
        isGuest={isGuest}
        email={email}
        summary={summary}
        pct={pct}
        recent={recent}
        account={account}
        onBack={onBack}
      />
    );
  return (
    <InfoStage onBack={onBack}>
      <Panel style={portrait ? styles.panelP : styles.profileLeft}>
        <View style={styles.idRow}>
          <Frame color={A.cyan} shadow={8} style={styles.badge}>
            {avatar ? (
              <PixelAvatar avatar={avatar} size={portrait ? 80 : 128} />
            ) : (
              <PixelArtView art="emblem" width={portrait ? 80 : 128} height={portrait ? 70 : 112} />
            )}
          </Frame>
          <View style={{ flex: 1, gap: 12 }}>
            <Txt font="press" size={24} color={A.muted}>
              {t('arcade.profile.kicker')}
            </Txt>
            <Txt
              font="press"
              size={portrait ? 28 : 40}
              color={A.yellow}
              shadow={titleShadow(4).textShadow}
              numberOfLines={1}
              accessibilityRole="header"
              style={NAME_LTR}
            >
              {up(name)}
            </Txt>
            <Txt size={portrait ? 26 : 32} color={isGuest ? A.pink : A.cyan} numberOfLines={2}>
              {isGuest
                ? t('arcade.profile.guest')
                : t('arcade.profile.account', { email: email ?? '' })}
            </Txt>
          </View>
        </View>

        <View style={[styles.statGrid, portrait && styles.statGridP]}>
          <BigStat
            value={String(summary.played)}
            label={t('arcade.profile.played')}
            color={A.text}
          />
          <BigStat value={String(summary.won)} label={t('arcade.profile.won')} color={A.yellow} />
          <BigStat value={pct} label={t('arcade.profile.accuracy')} color={A.red} />
          <BigStat
            size={28}
            value={hudScore(summary.best)}
            label={t('arcade.profile.best')}
            color={A.cyan}
          />
        </View>

        <Txt font="press" size={24} accessibilityRole="header">
          {t('arcade.profile.recent')}
        </Txt>
        <View style={{ gap: 10 }}>
          {recent.length === 0 ? (
            <Txt size={32} color={A.muted}>
              {t('arcade.profile.noGames')}
            </Txt>
          ) : (
            recent.map((r) => (
              <View key={r.id} style={styles.recentRow}>
                <Txt
                  size={32}
                  color={r.won ? A.yellow : A.red}
                  style={{ width: portrait ? 120 : 150 }}
                >
                  {r.won ? t('arcade.scores.win') : t('arcade.scores.loss')}
                </Txt>
                <Txt size={32} color={A.text} style={{ flex: 1 }} numberOfLines={1}>
                  {t('arcade.profile.versus', { name: up(r.opponentName) })}
                  {portrait ? null : (
                    <Txt
                      size={32}
                      color={A.faded}
                    >{` · ${t(`arcade.scores.modes.${r.mode}`)} · T${r.turns}`}</Txt>
                  )}
                </Txt>
                <Txt font="press" size={24} color={A.textSoft}>
                  {hudScore(r.score)}
                </Txt>
              </View>
            ))
          )}
        </View>
      </Panel>

      <Panel style={portrait ? styles.panelP : styles.profileRight}>{account}</Panel>
    </InfoStage>
  );
}

function BigStat({
  value,
  label,
  color,
  size = 40,
}: {
  value: string;
  label: string;
  color: string;
  size?: number;
}) {
  const { portrait } = useLayout();
  return (
    <View style={[styles.bigStat, portrait && styles.bigStatP]}>
      <Txt
        font="press"
        size={size}
        lh={1.25}
        color={color}
        shadow={`4px 4px 0px ${A.bgDeep}`}
        numberOfLines={1}
      >
        {value}
      </Txt>
      <Txt size={30} lh={1} color={A.muted}>
        {label}
      </Txt>
    </View>
  );
}

/* ───────────── Nasıl oynanır ───────────── */

/** Tasarımdaki işaretlerin canlı örneği: iskele/vurulan/batan gemi, ıska, nişangâh. */
const LEGEND: GridConfig = {
  C: 16,
  ships: [
    [0, 1, 5, 0, '', 'galleon'],
    [7, 3, 3, 1, 's', 'brig'],
    [1, 7, 2, 0, '', 'sloop'],
  ],
  hit: [
    [2, 1],
    [7, 3],
    [7, 4],
    [7, 5],
  ],
  miss: [
    [3, 4],
    [5, 8],
    [1, 5],
  ],
  aim: [4, 6],
};

const STEPS = ['place', 'fire', 'sink'] as const;

export function HowToScreen({ onBack, onPlay }: { onBack: () => void; onPlay?: () => void }) {
  const { portrait, phone } = useLayout();
  if (phone) return <HowToPhone onBack={onBack} onPlay={onPlay} />;
  return (
    <InfoStage onBack={onBack}>
      <Panel style={portrait ? styles.panelP : styles.howLeft}>
        <Title>{t('arcade.how.title')}</Title>
        {STEPS.map((k, i) => (
          <View key={k} style={styles.step}>
            <View style={styles.stepNum}>
              <Txt font="press" size={28} color={A.ink}>
                {String(i + 1)}
              </Txt>
            </View>
            <View style={{ flex: 1, gap: 6 }}>
              <Txt font="press" size={24} color={A.yellow}>
                {t(`arcade.how.${k}.title`)}
              </Txt>
              <Txt size={32} color={A.textSoft}>
                {t(`arcade.how.${k}.text`)}
              </Txt>
            </View>
          </View>
        ))}
        <Txt font="press" size={24} accessibilityRole="header">
          {t('arcade.how.fleet')}
        </Txt>
        <View style={{ gap: 10 }}>
          {FLEET.map(({ ship, size }) => (
            <View key={ship} style={styles.fleetRow}>
              <View style={styles.fleetArt}>
                <PixelArtView art={ART[ship]} width={size * 30} height={30} />
              </View>
              <Txt size={32} color={A.text}>
                {`${up(t(`ships.${ship}`))} · ${t('arcade.how.cells', { n: size })}`}
              </Txt>
            </View>
          ))}
        </View>
      </Panel>

      <Panel style={portrait ? styles.panelP : styles.howRight}>
        <Txt font="press" size={24} accessibilityRole="header">
          {t('arcade.how.legend')}
        </Txt>
        {portrait ? (
          <GridInFlow
            size={400}
            labels={false}
            frameColor={A.red}
            config={LEGEND}
            style={{ alignSelf: 'center' }}
            accessibilityLabel={t('arcade.how.legend')}
          />
        ) : null}
        <View style={portrait ? styles.legendListP : styles.legendList}>
          {(['ship', 'hit', 'sunk', 'miss', 'aim'] as const).map((k) => (
            <Txt key={k} size={30} color={A.textSoft}>
              <Txt size={30} color={legendColors()[k]}>
                {'■ '}
              </Txt>
              {t(`arcade.how.marks.${k}`)}
            </Txt>
          ))}
        </View>
        <View style={portrait ? { gap: 12 } : styles.keys}>
          <Txt font="press" size={24} accessibilityRole="header">
            {t('arcade.how.controls')}
          </Txt>
          {(['aim', 'fire', 'rotate', 'drag'] as const).map((k) => (
            <View key={k} style={styles.keyRow}>
              <View style={styles.keyCap}>
                <Txt size={30} lh={1} color={A.yellow}>
                  {t(`arcade.how.keys.${k}.key`)}
                </Txt>
              </View>
              <Txt size={30} color={A.textSoft} style={{ flex: 1 }}>
                {t(`arcade.how.keys.${k}.text`)}
              </Txt>
            </View>
          ))}
        </View>
        <View style={{ flex: 1 }} />
        {onPlay ? <PxButton label={t('arcade.how.play')} onPress={onPlay} /> : null}
      </Panel>
      {/* Izgara tasarım tuvali koordinatında: panelin kardeşi olmalı. */}
      {portrait ? null : (
        <GridBoard
          left={1112}
          top={262}
          size={400}
          frameColor={A.red}
          config={LEGEND}
          accessibilityLabel={t('arcade.how.legend')}
        />
      )}
    </InfoStage>
  );
}

const legendColors = () =>
  ({
    ship: '#c08a4a',
    hit: A.red,
    sunk: A.pink,
    miss: A.periwinkle,
    aim: A.yellow,
  }) as const;

/* ───────────── 404 ───────────── */

export function NotFoundScreen({ onHome }: { onHome: () => void }) {
  const blink = useBlink(500);
  const { portrait, phone } = useLayout();
  if (phone) return <NotFoundPhone onHome={onHome} blink={blink} />;
  return (
    <Stage dim={DIM.cover}>
      <Hud label="1UP" value="000000" style={[styles.hud, portrait && { left: 24, top: 40 }]} />
      <View style={[styles.center, portrait && { top: 0 }]}>
        <Frame color={A.text} shadow={18} style={[styles.lostCard, portrait && styles.lostCardP]}>
          <PixelArtView art="sloop" width={240} height={120} />
          <Txt
            font="press"
            size={portrait ? 72 : 96}
            color={A.red}
            shadow={titleShadow(6).textShadow}
            accessibilityRole="header"
          >
            404
          </Txt>
          <Title>{t('arcade.lost.title')}</Title>
          <Txt size={34} align="center" color={A.textSoft}>
            {t('arcade.lost.text')}
          </Txt>
          <PxButton
            label={t('arcade.lost.home')}
            onPress={onHome}
            style={{ alignSelf: 'stretch' }}
          />
          <Txt font="press" size={24} color={blink ? A.yellow : 'transparent'} aria-hidden>
            GAME OVER
          </Txt>
        </Frame>
      </View>
    </Stage>
  );
}

/* ───────────── Telefon (tuval yok, gerçek css px) ───────────── */

/**
 * Telefon etiket yazısı: Arapçanın Press Start 2P'de glifi yok (sistem yazı tipine düşer, 8–12 px
 * okunmaz, boşlukları çok geniş). Arapçada VT323 ile ve daha büyük yazılır.
 */
export function phoneLabel(size: number): { font: 'press' | 'vt'; size: number } {
  return isRtl() ? { font: 'vt', size: size + 8 } : { font: 'press', size };
}

/** Telefon düğme yazısı boyutu (Arapçada sistem yazı tipi için daha büyük). */
export const phoneBtn = () => (isRtl() ? M.press.title : M.press.label);

/** Form/bölüm etiketi (MLabel'ın Arapçada okunur hâli). */
export function PhoneLabel({ children, color = A.muted }: { children: string; color?: string }) {
  return (
    <Txt {...phoneLabel(M.press.label)} lh={1.4} color={color}>
      {children}
    </Txt>
  );
}

/**
 * Formlu telefon ekranlarının kaydırma alanı (MScreen scroll={false} bleed içinde, aynı boşluklar).
 * MScreen'in ScrollView'ı keyboardDismissMode="on-drag" kullanıyor; RN-web bunu her kaydırma
 * olayında uygular: tarayıcı odaktaki alanı görünür yapmak için kaydırınca bile klavye kapanır.
 */
export function PhoneFormScroll({ children }: { children: ReactNode }) {
  return (
    <ScrollView
      style={ps.flex1}
      contentContainerStyle={ps.formBody}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

/** Hub sekmelerinde üst çubuğun sağı: kese (girişliyken, sekme çubuğu varken) + ayarlar. */
function HubRight() {
  const tab = useHubTab();
  return (
    <>
      {tab ? <MCoinChip /> : null}
      <MGearButton />
    </>
  );
}

/** Telefon ızgarası: canlı piksel ızgara + ince (3 px) çift çerçeve. Etkileşimsiz (kapak, kurallar). */
export function PhoneGrid({
  size,
  config,
  frameColor,
  accessibilityLabel,
}: {
  size: number;
  config: GridConfig;
  frameColor: string;
  accessibilityLabel?: string;
}) {
  return (
    <View
      style={[
        ps.grid,
        { width: size + 2 * M.border, height: size + 2 * M.border, borderColor: frameColor },
      ]}
      role={accessibilityLabel ? 'img' : undefined}
      aria-label={accessibilityLabel}
      aria-hidden={accessibilityLabel ? undefined : true}
      pointerEvents="none"
    >
      <PixelGrid {...config} size={size} />
    </View>
  );
}

/** Sıra rozeti: 1. sarı dolgu, 2. camgöbeği, 3. pembe çerçeve; diğerleri sönük. */
function RankBadge({ i }: { i: number }) {
  const ring = i === 1 ? A.cyan : i === 2 ? A.pink : null;
  return (
    <View style={[ps.rank, i === 0 ? ps.rankGold : ring ? { borderColor: ring } : null]}>
      <Txt font="press" size={M.press.label} color={i === 0 ? A.ink : (ring ?? A.muted)}>
        {String(i + 1)}
      </Txt>
    </View>
  );
}

function ScoresPhone({
  entries,
  highlightId,
  onBack,
  blink,
}: {
  entries: readonly ScoreEntry[];
  highlightId?: string;
  onBack: () => void;
  blink: boolean;
}) {
  return (
    <MScreen title={t('arcade.scores.title')} onBack={onBack} right={<HubRight />}>
      <View style={ps.list} role="list">
        {entries.map((e, i) => {
          const mine = Boolean(e.record);
          // Son oyunun kaydı: satır sarı yanıp söner.
          const flash = Boolean(highlightId) && e.record?.id === highlightId && blink;
          return (
            <View
              key={`${e.name}-${e.score}-${i}`}
              role="listitem"
              style={[ps.scoreRow, mine && ps.scoreRowMine, flash && ps.scoreRowFlash]}
            >
              <RankBadge i={i} />
              <View style={ps.grow}>
                <Txt
                  font="press"
                  size={M.press.label}
                  lh={1.4}
                  color={flash ? A.ink : mine ? A.text : A.textSoft}
                  numberOfLines={1}
                >
                  {e.name}
                </Txt>
                <Txt
                  size={M.vt.small}
                  lh={1.05}
                  color={flash ? A.ink : mine ? A.cyan : A.faded}
                  numberOfLines={1}
                >
                  {e.record ? modeShort(e.record) : t('arcade.scores.legend')}
                </Txt>
              </View>
              <Txt font="press" size={M.press.label} color={flash ? A.ink : A.text}>
                {hudScore(e.score)}
              </Txt>
            </View>
          );
        })}
      </View>
      <MPanel>
        <Txt size={M.vt.small} lh={1.15} align="center" color={A.textSoft}>
          {t('arcade.scores.hint')}
        </Txt>
      </MPanel>
    </MScreen>
  );
}

function PhoneStat({
  value,
  label,
  color,
  size = M.press.hero,
}: {
  value: string;
  label: string;
  color: string;
  size?: number;
}) {
  return (
    <View style={ps.stat}>
      <Txt
        font="press"
        size={size}
        lh={1.3}
        color={color}
        shadow={mShadow(2)}
        numberOfLines={1}
        style={{ writingDirection: 'ltr' }}
      >
        {value}
      </Txt>
      <Txt size={M.vt.small} lh={1} align="center" color={A.muted} numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

function ProfilePhone({
  name,
  avatar,
  isGuest,
  email,
  summary,
  pct,
  recent,
  account,
  onBack,
}: {
  name: string;
  avatar?: string;
  isGuest: boolean;
  email?: string | null;
  summary: ProfileSummary;
  pct: string;
  recent: readonly GameRecord[];
  account: ReactNode;
  onBack: () => void;
}) {
  const win = t('arcade.scores.win');
  const loss = t('arcade.scores.loss');
  // Sonuç rozetleri aynı genişlikte (Press Start'ta harf = 1 em).
  const tag = phoneLabel(M.press.tiny);
  const tagW = isRtl() ? 72 : Math.max([...win].length, [...loss].length) * M.press.tiny + 16;
  return (
    <MScreen
      title={t('arcade.profile.kicker')}
      onBack={onBack}
      right={<HubRight />}
      dim={DIM.game}
      scroll={false}
      bleed
    >
      <PhoneFormScroll>
        <MPanel style={ps.idCard}>
          <View style={ps.badge}>
            {avatar ? (
              <PixelAvatar avatar={avatar} size={48} />
            ) : (
              <PixelArtView art="emblem" width={48} height={42} />
            )}
          </View>
          <View style={ps.grow}>
            <Txt
              font="press"
              size={M.press.title}
              lh={1.4}
              color={A.yellow}
              shadow={mTitleShadow()}
              numberOfLines={1}
              accessibilityRole="header"
              style={NAME_LTR}
            >
              {up(name)}
            </Txt>
            <Txt size={M.vt.small} lh={1.1} color={isGuest ? A.pink : A.cyan} numberOfLines={2}>
              {isGuest
                ? t('arcade.profile.guest')
                : t('arcade.profile.account', { email: email ?? '' })}
            </Txt>
          </View>
        </MPanel>

        <View style={ps.stats}>
          <PhoneStat
            value={String(summary.played)}
            label={t('arcade.profile.played')}
            color={A.text}
          />
          <PhoneStat value={String(summary.won)} label={t('arcade.profile.won')} color={A.yellow} />
          <PhoneStat value={pct} label={t('arcade.profile.accuracy')} color={A.red} />
          <PhoneStat
            size={M.press.title}
            value={hudScore(summary.best)}
            label={t('arcade.profile.best')}
            color={A.cyan}
          />
        </View>

        <MTitle>{t('arcade.profile.recent')}</MTitle>
        <MPanel style={{ gap: 4 }}>
          {recent.length === 0 ? (
            <Txt size={M.vt.body} color={A.muted}>
              {t('arcade.profile.noGames')}
            </Txt>
          ) : (
            recent.map((r, i) => (
              <View key={r.id} style={[ps.recentRow, i > 0 && ps.recentSep]}>
                <View style={[ps.result, { width: tagW }, r.won ? ps.resultWin : ps.resultLoss]}>
                  <Txt {...tag} lh={1.3} color={r.won ? A.ink : A.red}>
                    {r.won ? win : loss}
                  </Txt>
                </View>
                <View style={ps.grow}>
                  <Txt size={M.vt.body} lh={1.05} color={A.text} numberOfLines={1}>
                    {t('arcade.profile.versus', { name: up(r.opponentName) })}
                  </Txt>
                  <Txt size={M.vt.small} lh={1.05} color={A.muted} numberOfLines={1}>
                    {`${t(`arcade.scores.modes.${r.mode}`)} · T${r.turns}`}
                  </Txt>
                </View>
                <Txt font="press" size={M.press.label} color={A.textSoft}>
                  {hudScore(r.score)}
                </Txt>
              </View>
            ))
          )}
        </MPanel>

        {account}
      </PhoneFormScroll>
    </MScreen>
  );
}

/** Dokunmatik kontroller (telefonda klavye/fare yerine). */
const TOUCH = ['place', 'drag', 'rotate', 'fire'] as const;
const LEGEND_KEYS = ['ship', 'hit', 'sunk', 'miss', 'aim'] as const;

function HowToPhone({ onBack, onPlay }: { onBack: () => void; onPlay?: () => void }) {
  const { width } = useWindowDimensions();
  // Panel iç genişliği: ekran − kenar boşluğu − panel dolgusu − çerçeve.
  const inner = width - 4 * M.pad - 2 * M.border;
  const grid = Math.max(120, Math.min(240, Math.floor((inner - 4 * M.border) / 10) * 10));
  const keys = TOUCH.map((k) => t(`arcade.how.touch.${k}.key`));
  const capW = 112;
  const capFs = fitPress(keys, capW - 2 * M.border - 12);
  return (
    <MScreen
      title={t('arcade.how.title')}
      onBack={onBack}
      right={<MGearButton />}
      dim={DIM.game}
      footer={
        onPlay ? (
          <MButton label={t('arcade.how.play')} size={phoneBtn()} onPress={onPlay} />
        ) : undefined
      }
    >
      <MPanel style={{ gap: 16 }}>
        {STEPS.map((k, i) => (
          <View key={k} style={ps.step}>
            <View style={ps.stepNum}>
              <Txt font="press" size={M.press.label} color={A.ink}>
                {String(i + 1)}
              </Txt>
            </View>
            <View style={[ps.grow, { gap: 4 }]}>
              <Txt {...phoneLabel(M.press.label)} lh={1.4} color={A.text}>
                {t(`arcade.how.${k}.title`)}
              </Txt>
              <Txt size={M.vt.body} lh={1.1} color={A.textSoft}>
                {t(`arcade.how.${k}.text`)}
              </Txt>
            </View>
          </View>
        ))}
      </MPanel>

      <MTitle>{t('arcade.how.controls')}</MTitle>
      <MPanel>
        {TOUCH.map((k, i) => (
          <View key={k} style={ps.keyRow}>
            <View style={[ps.keyCap, { width: capW }]}>
              <Txt {...phoneLabel(capFs)} lh={1.3} align="center" color={A.text}>
                {keys[i]}
              </Txt>
            </View>
            <Txt size={M.vt.body} lh={1.1} color={A.textSoft} style={ps.grow}>
              {t(`arcade.how.touch.${k}.text`)}
            </Txt>
          </View>
        ))}
      </MPanel>

      <MTitle>{t('arcade.how.legend')}</MTitle>
      <MPanel style={{ alignItems: 'center', gap: 16 }}>
        <PhoneGrid
          size={grid}
          config={LEGEND}
          frameColor={A.red}
          accessibilityLabel={t('arcade.how.legend')}
        />
        <View style={ps.legend}>
          {LEGEND_KEYS.map((k) => (
            <View key={k} style={ps.legendItem}>
              <View style={[ps.swatch, { backgroundColor: legendColors()[k] }]} />
              <Txt size={M.vt.body} lh={1} color={A.textSoft} style={ps.grow}>
                {t(`arcade.how.marks.${k}`)}
              </Txt>
            </View>
          ))}
        </View>
      </MPanel>

      <MTitle>{t('arcade.how.fleet')}</MTitle>
      <MPanel style={{ gap: 10 }}>
        {FLEET.map(({ ship, size }) => (
          <View key={ship} style={ps.fleetRow}>
            <View style={ps.fleetArt}>
              <PixelArtView art={ART[ship]} width={size * 20} height={20} />
            </View>
            <Txt size={M.vt.body} lh={1.1} color={A.text} style={ps.grow}>
              {`${up(t(`ships.${ship}`))} · ${t('arcade.how.cells', { n: size })}`}
            </Txt>
          </View>
        ))}
      </MPanel>
    </MScreen>
  );
}

function NotFoundPhone({ onHome, blink }: { onHome: () => void; blink: boolean }) {
  return (
    <MScreen
      titleNode={<MBrand />}
      footer={<MButton label={t('arcade.lost.home')} size={phoneBtn()} onPress={onHome} />}
      contentStyle={ps.lostBody}
    >
      <MPanel style={ps.lostCard}>
        <PixelArtView art="sloop" width={120} height={60} />
        <Txt
          font="press"
          size={48}
          lh={1.2}
          color={A.red}
          shadow={titleShadow(3).textShadow}
          accessibilityRole="header"
          style={{ writingDirection: 'ltr' }}
        >
          404
        </Txt>
        <MTitle>{t('arcade.lost.title')}</MTitle>
        <Txt size={M.vt.body} lh={1.15} align="center" color={A.textSoft}>
          {t('arcade.lost.text')}
        </Txt>
        <Txt
          font="press"
          size={M.press.label}
          color={blink ? A.yellow : 'transparent'}
          shadow={blink ? mShadow(2) : undefined}
          aria-hidden
        >
          GAME OVER
        </Txt>
      </MPanel>
    </MScreen>
  );
}

const ps = themed(() =>
  StyleSheet.create({
    grow: { flex: 1, minWidth: 0 },
    flex1: { flex: 1 },
    formBody: { padding: M.pad, gap: M.gap + 4 },
    grid: {
      borderWidth: M.border,
      boxShadow: `0px 0px 0px 3px ${A.frameOuter}, 6px 6px 0px 3px ${A.bgDeep}`,
      margin: 3,
    },
    list: { gap: 8 },
    scoreRow: {
      minHeight: 56,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 8,
      paddingHorizontal: 12,
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: mShadow(3),
    },
    scoreRowMine: { borderColor: A.cyan },
    scoreRowFlash: { backgroundColor: A.yellow, borderColor: A.yellowHi },
    rank: {
      width: 34,
      height: 34,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.lineDim,
    },
    rankGold: {
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 3px 0px ${A.orangeSh}`,
    },
    idCard: { flexDirection: 'row', alignItems: 'center', gap: 14 },
    badge: {
      padding: 8,
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.cyan,
      boxShadow: mShadow(3),
    },
    stats: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    stat: {
      flexBasis: '40%',
      flexGrow: 1,
      minHeight: 76,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 10,
      paddingHorizontal: 8,
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: mShadow(3),
    },
    recentRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52 },
    recentSep: { borderTopWidth: 2, borderColor: A.lineDim },
    result: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 6,
      borderWidth: 2,
    },
    resultWin: { backgroundColor: A.yellow, borderColor: A.yellowHi },
    resultLoss: { backgroundColor: A.input, borderColor: A.red },
    step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
    stepNum: {
      width: 34,
      height: 34,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.yellow,
      borderWidth: M.border,
      borderColor: A.yellowHi,
      boxShadow: `0px 3px 0px ${A.orangeSh}`,
    },
    keyRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    keyCap: {
      minHeight: 40,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 6,
      paddingHorizontal: 6,
      backgroundColor: A.input,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    },
    legend: { flexDirection: 'row', flexWrap: 'wrap', alignSelf: 'stretch', rowGap: 10 },
    legendItem: { width: '50%', flexDirection: 'row', alignItems: 'center', gap: 8 },
    swatch: { width: 14, height: 14, borderWidth: 2, borderColor: A.bgDeep },
    fleetRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 28 },
    fleetArt: { width: 104 },
    lostBody: { flexGrow: 1, justifyContent: 'center' },
    lostCard: { alignItems: 'center', gap: 14, paddingVertical: 24 },
  }),
);

const styles = themed(() =>
  StyleSheet.create({
    pScroll: { position: 'absolute', left: 20, top: 118, width: 680, bottom: 0 },
    pScrollBody: { gap: 14, paddingBottom: 20 },
    panelP: { padding: 24, gap: 18 },
    scoreCardP: { width: 680, padding: 24, gap: 18 },
    statGridP: { flexWrap: 'wrap' },
    bigStatP: { flexBasis: '45%', flexGrow: 1 },
    legendListP: { gap: 8 },
    lostCardP: { width: 640, padding: 36, gap: 20 },
    center: {
      ...StyleSheet.absoluteFill,
      top: 132,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hud: { position: 'absolute', left: 96, top: 48 },
    scoreCard: {
      width: 1100,
      padding: 48,
      gap: 28,
      alignItems: 'stretch',
      backgroundColor: A.panel,
    },
    scoreHead: {
      flexDirection: 'row',
      paddingBottom: 12,
      borderBottomWidth: 4,
      borderColor: A.lineDim,
    },
    scoreRow: { flexDirection: 'row', alignItems: 'center' },
    cRank: { width: 110 },
    cName: { width: 380 },
    cMode: { flex: 1 },
    cScore: { width: 230 },
    profileLeft: {
      position: 'absolute',
      left: 56,
      top: 164,
      width: 1088,
      height: 880,
      padding: 48,
      gap: 32,
    },
    profileRight: {
      position: 'absolute',
      left: 1168,
      top: 164,
      width: 696,
      height: 880,
      padding: 48,
      gap: 24,
    },
    idRow: { flexDirection: 'row', alignItems: 'center', gap: 40 },
    badge: { padding: 20, backgroundColor: A.input },
    statGrid: { flexDirection: 'row', gap: 16 },
    bigStat: {
      flex: 1,
      alignItems: 'center',
      gap: 12,
      paddingVertical: 24,
      borderWidth: 4,
      borderColor: A.lineDim,
      backgroundColor: A.input,
    },
    recentRow: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    howLeft: {
      position: 'absolute',
      left: 56,
      top: 164,
      width: 984,
      height: 880,
      padding: 48,
      gap: 26,
    },
    howRight: {
      position: 'absolute',
      left: 1064,
      top: 164,
      width: 800,
      height: 880,
      padding: 48,
      gap: 16,
    },
    step: { flexDirection: 'row', gap: 24, alignItems: 'flex-start' },
    stepNum: {
      width: 56,
      height: 56,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: A.yellow,
      borderWidth: 4,
      borderColor: A.yellowHi,
      boxShadow: `0px 4px 0px ${A.orangeSh}`,
    },
    fleetRow: { flexDirection: 'row', alignItems: 'center', gap: 24 },
    fleetArt: { width: 170, alignItems: 'flex-start' },
    legendList: { position: 'absolute', left: 500, top: 98, width: 240, gap: 10 },
    // Başlık ızgaranın gölgesinin altında başlasın (ızgara + çerçeve + gölge ≈ 688).
    keys: { marginTop: 448, gap: 10 },
    keyRow: { flexDirection: 'row', alignItems: 'center', gap: 20 },
    keyCap: {
      minWidth: 190,
      alignItems: 'center',
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderWidth: 4,
      borderColor: A.line,
      backgroundColor: A.input,
      boxShadow: `0px 4px 0px ${A.bgDeep}`,
    },
    lostCard: {
      width: 760,
      padding: 48,
      gap: 24,
      alignItems: 'center',
      backgroundColor: A.panel,
    },
  }),
);
