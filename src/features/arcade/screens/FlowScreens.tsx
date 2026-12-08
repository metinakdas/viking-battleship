import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

import { shotStats, shipCells, type Placement } from '@/game';
import { ltr, percent, t, upperLocale } from '@/i18n';
import { vibrate } from '@/services/haptics';
import { playSound } from '@/services/sound';
import type { GameSnapshot } from '@/services/transport/types';

import type { GridShip } from '../canvas/pixelGrid';
import { GameHeader } from '../chrome';
import { GridBoard, GridInFlow, PhoneGrid, phoneCell } from '../GridBoard';
import {
  Chip,
  Frame,
  Panel,
  PixelArtView,
  PxButton,
  Stage,
  Txt,
  Blink,
  useLayout,
  CoinIcon,
} from '../kit';
import { hudScore } from '@/features/records/score';
import { lookFrom } from '@/features/shop/catalog';
import { useWallet } from '@/store/walletStore';

import { fitPress, M, MButton, MPanel, MScreen, MSegment, mShadow, mTitleShadow } from '../mobile';
import { A, DIM, titleShadow, themed } from '../theme';

const up = (s: string) => s.toLocaleUpperCase(upperLocale());

/** Simge ile kelime ayrı satıra düşmesin ("▶ RÖVANŞ"). */
const nbsp = (s: string) => s.replace(/^(\S) /, '$1\u00a0').replace(/ (\S)$/, '\u00a0$1');

/**
 * Telefon başlığı: en uzun kelime satıra sığacak en büyük Press Start boyu (24 → 16). Kelimeler
 * bölünmez, başlık gerekirse satır kırar.
 */
function phoneTitleSize(text: string, width: number, max: number = M.press.hero): number {
  return fitPress(text.split(/\s+/), width, max, M.press.title);
}

/** Telefon kartının iç genişliği (gövde + panel kenar boşlukları düşülmüş). */
const phoneCardInner = (width: number) => width - 2 * M.pad - 2 * M.border - 2 * M.pad;

/** Ortada çift çerçeveli kart (giriş kartıyla aynı dil). */
export function CenterCard({
  children,
  chip,
  onBack,
}: {
  children: ReactNode;
  chip?: string;
  /** Üst çubukta geri düğmesi (ayarlar, ses ve dil düğmeleriyle birlikte). */
  onBack?: () => void;
}) {
  const { portrait, phone } = useLayout();
  if (phone) {
    // Telefon: mod etiketi üst çubukta; kart ekranın ortasında, ekran genişliğinde.
    return (
      <MScreen title={chip} onBack={onBack} dim={DIM.cover} contentStyle={styles.pCenter}>
        <MPanel style={styles.pCard}>
          <PixelArtView art="emblem" width={64} height={56} />
          {children}
        </MPanel>
      </MScreen>
    );
  }
  return (
    <Stage dim={DIM.cover}>
      {onBack ? (
        <GameHeader onBack={onBack} right={chip ? <Chip label={chip} color={A.cyan} /> : null} />
      ) : null}
      <View style={styles.center}>
        <Frame color={A.text} shadow={18} style={[styles.card, portrait && styles.cardP]}>
          <PixelArtView art="emblem" width={112} height={98} />
          {children}
        </Frame>
      </View>
      {chip && !onBack ? (
        <View style={[styles.cornerChip, portrait && { left: 20, top: 36 }]}>
          <Chip label={chip} color={A.cyan} />
        </View>
      ) : null}
    </Stage>
  );
}

export function BigTitle({ children, color = A.yellow }: { children: string; color?: string }) {
  const { portrait, phone } = useLayout();
  const { width } = useWindowDimensions();
  if (phone) {
    return (
      <Txt
        font="press"
        size={phoneTitleSize(children, phoneCardInner(width))}
        lh={1.4}
        align="center"
        color={color}
        shadow={mTitleShadow()}
        accessibilityRole="header"
      >
        {children}
      </Txt>
    );
  }
  return (
    <Txt
      font="press"
      size={portrait ? 32 : 40}
      ls={3}
      align="center"
      color={color}
      shadow={titleShadow(4).textShadow}
      accessibilityRole="header"
    >
      {children}
    </Txt>
  );
}

/** Kendi filon hazır, rakip hâlâ diziyor. */
export function WaitingScreen({
  opponentName,
  modeLabel,
  onLeave,
}: {
  opponentName: string;
  modeLabel: string;
  onLeave: () => void;
}) {
  const { phone } = useLayout();
  const ts = phone ? M.vt.body : 36;
  return (
    <CenterCard chip={modeLabel}>
      <BigTitle>{t('arcade.flow.readyTitle')}</BigTitle>
      <Txt
        size={ts}
        align="center"
        color={A.textSoft}
        role="status"
        accessibilityLiveRegion="polite"
      >
        {t('arcade.flow.waiting', { name: up(opponentName) })}
        <Txt size={ts} color={A.yellow}>
          <Blink ms={600}>{(on) => (on ? ' ■' : '  ')}</Blink>
        </Txt>
      </Txt>
      {phone ? (
        <MButton
          label={nbsp(t('arcade.flow.menu'))}
          variant="secondary"
          onPress={onLeave}
          style={styles.stretch}
        />
      ) : (
        <PxButton
          label={t('arcade.flow.menu')}
          variant="secondary"
          onPress={onLeave}
          style={styles.stretch}
        />
      )}
    </CenterCard>
  );
}

/** Aynı cihaz: sıra değişiminde perde. Perde inene kadar hiçbir tahta görünmez. */
export function HandoffScreen({
  to,
  from,
  onReady,
}: {
  to: string;
  from: string;
  onReady: () => void;
}) {
  const { phone } = useLayout();
  return (
    <CenterCard chip={t('arcade.modes.hotseat')}>
      <Txt font="press" size={phone ? M.press.label : 24} align="center" color={A.cyan} ls={2}>
        {t('arcade.flow.handoffKicker')}
      </Txt>
      <BigTitle>{t('arcade.flow.handoffTitle', { name: up(to) })}</BigTitle>
      <Txt
        size={phone ? M.vt.body : 34}
        align="center"
        color={A.textSoft}
        accessibilityLiveRegion="assertive"
      >
        {t('arcade.flow.handoffHint', { other: up(from) })}
      </Txt>
      {phone ? (
        <MButton
          label={nbsp(t('arcade.flow.handoffReady'))}
          onPress={onReady}
          style={styles.stretch}
        />
      ) : (
        <PxButton label={t('arcade.flow.handoffReady')} onPress={onReady} style={styles.stretch} />
      )}
      <Blink ms={500}>
        {(on) => (
          <Txt
            font="press"
            size={phone ? M.press.label : 24}
            align="center"
            color={on ? A.yellow : 'transparent'}
            aria-hidden
          >
            {t('arcade.flow.handoffBlink')}
          </Txt>
        )}
      </Blink>
    </CenterCard>
  );
}

/** Oyun sonu: sonuç, sebep, iki tahta (rakip filosu açık), istatistikler, rövanş. */
export function GameOverScreen({
  snapshot,
  neutral,
  opponentName,
  score,
  newHigh,
  gold,
  onRematch,
  rematchLabel,
  notice,
  onLobby,
}: {
  /** Rövanş düğmesinin yazısı (çevrimiçi: "RÖVANŞI KABUL ET"). */
  rematchLabel?: string;
  /** Rövanş düğmesinin yerinde gösterilen durum (çevrimiçi: "RAKİP BEKLENİYOR…"). */
  notice?: string;
  /** Arcade skoru (aynı cihazda gösterilmez). */
  score?: number;
  /** Rekor tablosunun zirvesi. */
  newHigh?: boolean;
  /** Maçta kazanılan/kaybedilen altın. */
  gold?: number;
  snapshot: GameSnapshot;
  /** Bilgisayara karşı: "CPU". */
  opponentName?: string;
  /** Aynı cihaz: "LAGERTHA KAZANDI!" gibi tarafsız başlık. */
  neutral?: boolean;
  onRematch?: () => void;
  onLobby: () => void;
}) {
  const { view, me, opponent } = snapshot;
  const iWon = view.winner === view.mySeat;
  const winner = iWon ? me : opponent;
  const loser = iWon ? opponent : me;
  const theirName = opponentName ?? up(opponent.displayName);
  const { portrait, phone } = useLayout();
  const { width } = useWindowDimensions();
  const { equipped } = useWallet();
  // Telefon: iki tahtadan hangisi gösteriliyor (rakip filosu açık, önce o).
  const [sideKey, setSideKey] = useState<'enemy' | 'own'>('enemy');

  useEffect(() => {
    playSound(iWon ? 'victory' : 'defeat');
    if (iWon) vibrate('win');
  }, [iWon]);

  const title = neutral
    ? t('arcade.over.winnerIs', { name: up(winner.displayName) })
    : iWon
      ? t('arcade.over.victory')
      : t('arcade.over.defeat');
  const reason = view.finishReason
    ? up(t(`gameOver.reasons.${view.finishReason}`, { name: loser.displayName }))
    : '';

  const ship = (p: Placement, sunk: boolean): GridShip => [
    p.origin.col,
    p.origin.row,
    shipCells(p).length,
    p.orientation === 'vertical' ? 1 : 0,
    sunk ? 's' : '',
    p.ship,
  ];
  const split = (shots: GameSnapshot['view']['me']['incoming']) => ({
    hit: shots.filter((s) => s.result !== 'miss').map((s) => [s.at.col, s.at.row] as const),
    miss: shots.filter((s) => s.result === 'miss').map((s) => [s.at.col, s.at.row] as const),
  });

  const sides = [
    {
      key: 'enemy',
      title: t('arcade.over.theirFleet', { name: theirName }),
      x: 56,
      frame: A.red,
      ships: (view.opponent.revealedFleet ?? []).map((p) =>
        ship(
          p,
          view.opponent.sunk.some((s) => s.ship === p.ship),
        ),
      ),
      shots: view.opponent.incoming,
      statsName: neutral ? up(me.displayName) : t('arcade.over.you'),
    },
    {
      key: 'own',
      title: neutral
        ? t('arcade.over.theirFleet', { name: up(me.displayName) })
        : t('arcade.battle.ownFleet'),
      x: 976,
      frame: A.cyan,
      ships: (view.me.fleet ?? []).map((p) => ship(p, view.me.sunk.includes(p.ship))),
      shots: view.me.incoming,
      statsName: theirName,
    },
  ];

  const header = (
    <GameHeader
      steps={[
        { label: t('arcade.steps.placementDone'), state: 'done' },
        { label: t('arcade.steps.battleDone'), state: 'done' },
      ]}
      right={
        <Chip
          label={t('arcade.battle.round', { n: Math.ceil(view.turnNumber / 2) })}
          color={A.yellow}
        />
      }
    />
  );
  const titleColor = iWon || neutral ? A.yellow : A.red;
  const pct = (st: { shots: number; accuracy: number }) =>
    percent(st.shots === 0 ? 0 : st.accuracy * 100);

  if (phone) {
    // Telefon: sonuç kartı (başlık, sebep, skor, altın), tahta seçici ve ekran genişliğinde tek
    // tahta + o tarafın atış istatistikleri. Rövanş ve menü altta sabit.
    const sd = sides.find((x) => x.key === sideKey) ?? sides[0];
    const st = shotStats(sd?.shots ?? []);
    const inner = phoneCardInner(width);
    return (
      <MScreen
        title={t('arcade.battle.round', { n: Math.ceil(view.turnNumber / 2) })}
        dim={DIM.game}
        footer={
          <View style={styles.pFoot}>
            {onRematch ? (
              <MButton
                label={nbsp(rematchLabel ?? t('arcade.over.rematch'))}
                onPress={onRematch}
                style={styles.pFootBtn}
              />
            ) : notice ? (
              <View style={styles.pNotice}>
                <Txt font="press" size={M.press.label} lh={1.4} color={A.cyan} role="status">
                  {notice}
                </Txt>
              </View>
            ) : null}
            <MButton
              label={nbsp(t('arcade.over.menu'))}
              variant="secondary"
              onPress={onLobby}
              style={[styles.pFootBtn, { minHeight: 54 }]}
            />
          </View>
        }
      >
        <MPanel style={styles.pHeroM}>
          <Txt
            font="press"
            size={phoneTitleSize(title, inner)}
            lh={1.4}
            align="center"
            color={titleColor}
            shadow={mTitleShadow()}
            accessibilityRole="header"
          >
            {title}
          </Txt>
          {reason ? (
            <Txt size={M.vt.body} align="center" color={A.cyan}>
              {reason}
            </Txt>
          ) : null}
          {score !== undefined ? (
            <View style={styles.pScore}>
              <View style={{ alignItems: 'center', gap: 6 }}>
                <Txt font="press" size={M.press.tiny} color={A.muted}>
                  {t('arcade.over.score')}
                </Txt>
                <Txt font="press" size={M.press.title} color={A.text} shadow={mShadow(2)}>
                  {hudScore(score)}
                </Txt>
              </View>
              {gold ? <GoldDelta gold={gold} phone /> : null}
            </View>
          ) : null}
          {newHigh ? (
            <Blink ms={400}>
              {(on) => (
                <Txt font="press" size={M.press.label} color={on ? A.yellow : A.pink}>
                  {t('arcade.over.newHigh')}
                </Txt>
              )}
            </Blink>
          ) : null}
        </MPanel>
        <MSegment
          label={t('arcade.battle.mobile.boards')}
          value={sideKey}
          onChange={setSideKey}
          options={sides.map((x) => ({ value: x.key as 'enemy' | 'own', label: x.title }))}
        />
        {sd ? (
          <MPanel style={styles.pBoardM}>
            <PhoneGrid
              cell={phoneCell(inner)}
              frameColor={sd.frame}
              config={{
                C: 16,
                ships: sd.ships,
                ...split(sd.shots),
                look: lookFrom(equipped, sd.key !== 'enemy'),
              }}
              accessibilityLabel={sd.title}
            />
            <Txt font="press" size={M.press.label} color={A.muted} numberOfLines={1}>
              {sd.statsName}
            </Txt>
            <View style={styles.pStats}>
              <PhoneStat value={String(st.shots)} label={t('arcade.battle.shots')} color={A.text} />
              <PhoneStat value={String(st.hits)} label={t('arcade.battle.hits')} color={A.red} />
              <PhoneStat value={pct(st)} label={t('arcade.battle.accuracy')} color={A.yellow} />
            </View>
          </MPanel>
        ) : null}
      </MScreen>
    );
  }

  if (portrait) {
    // Mobil: sonuç kartı (başlık, sebep, skor, tuşlar) + yan yana iki küçük tahta.
    return (
      <Stage dim={DIM.game}>
        {header}
        <View style={styles.pCol}>
          <Panel style={styles.pHero}>
            <Txt
              font="press"
              size={44}
              color={titleColor}
              shadow={titleShadow(4).textShadow}
              numberOfLines={1}
              accessibilityRole="header"
            >
              {title}
            </Txt>
            <Txt size={28} align="center" color={A.cyan}>
              {reason}
            </Txt>
            {score !== undefined ? (
              <View style={{ alignItems: 'center', gap: 6 }}>
                <Txt font="press" size={32} color={A.text}>
                  {t('arcade.over.score') + ' ' + hudScore(score)}
                </Txt>
                {gold ? <GoldDelta gold={gold} /> : null}
                {newHigh ? (
                  <Blink ms={400}>
                    {(on) => (
                      <Txt font="press" size={24} color={on ? A.yellow : A.pink}>
                        {t('arcade.over.newHigh')}
                      </Txt>
                    )}
                  </Blink>
                ) : null}
              </View>
            ) : null}
            <View style={styles.pActions}>
              {onRematch ? (
                <PxButton
                  label={rematchLabel ?? t('arcade.over.rematch')}
                  size={24}
                  onPress={onRematch}
                  style={{ flex: 1 }}
                />
              ) : notice ? (
                <Txt font="press" size={24} color={A.cyan} style={{ flex: 1 }} role="status">
                  {notice}
                </Txt>
              ) : null}
              <PxButton
                label={t('arcade.over.menu')}
                variant="secondary"
                onPress={onLobby}
                style={{ flex: 1 }}
              />
            </View>
          </Panel>
          <View style={styles.pBoards}>
            {sides.map((sd) => {
              const st = shotStats(sd.shots);
              return (
                <Panel key={sd.key} style={styles.pSide}>
                  <Txt font="press" size={24} numberOfLines={1}>
                    {sd.statsName}
                  </Txt>
                  <GridInFlow
                    size={300}
                    labels={false}
                    frameColor={sd.frame}
                    config={{
                      C: 12,
                      ships: sd.ships,
                      ...split(sd.shots),
                      look: lookFrom(equipped, sd.key !== 'enemy'),
                    }}
                    accessibilityLabel={sd.title}
                  />
                  <View style={styles.pStats}>
                    <OverStat
                      value={String(st.shots)}
                      label={t('arcade.battle.shots')}
                      color={A.text}
                      small
                    />
                    <OverStat
                      value={String(st.hits)}
                      label={t('arcade.battle.hits')}
                      color={A.red}
                      small
                    />
                    <OverStat
                      value={pct(st)}
                      label={t('arcade.battle.accuracy')}
                      color={A.yellow}
                      small
                    />
                  </View>
                </Panel>
              );
            })}
          </View>
        </View>
      </Stage>
    );
  }

  return (
    <Stage dim={DIM.game}>
      {header}

      <Panel style={styles.hero}>
        <View style={styles.heroText}>
          <Txt
            font="press"
            size={64}
            ls={4}
            color={iWon || neutral ? A.yellow : A.red}
            shadow={titleShadow(6).textShadow}
            numberOfLines={1}
            accessibilityRole="header"
          >
            {title}
          </Txt>
          <Txt size={36} color={A.cyan} numberOfLines={1}>
            {reason}
          </Txt>
        </View>
        {score !== undefined ? (
          <View style={styles.scoreBox}>
            <Txt font="press" size={24} color={A.muted}>
              {t('arcade.over.score')}
            </Txt>
            <Txt font="press" size={44} color={A.text} shadow={`4px 4px 0px ${A.bgDeep}`}>
              {hudScore(score)}
            </Txt>
            {newHigh ? (
              <Blink ms={400}>
                {(on) => (
                  <Txt font="press" size={24} color={on ? A.yellow : A.pink}>
                    {t('arcade.over.newHigh')}
                  </Txt>
                )}
              </Blink>
            ) : (
              // Yer tutucu (yükseklik değişmesin): ekran okuyucu bunu okumasın.
              <Txt font="press" size={24} color="transparent" aria-hidden>
                {t('arcade.over.newHigh')}
              </Txt>
            )}
            {gold ? <GoldDelta gold={gold} /> : null}
          </View>
        ) : null}
        <View style={styles.heroActions}>
          {onRematch ? (
            <PxButton label={rematchLabel ?? t('arcade.over.rematch')} onPress={onRematch} />
          ) : notice ? (
            <Txt font="press" size={24} align="center" color={A.cyan} role="status">
              {notice}
            </Txt>
          ) : null}
          <PxButton label={t('arcade.over.menu')} variant="secondary" onPress={onLobby} />
        </View>
      </Panel>

      {sides.map((s) => {
        const stats = shotStats(s.shots);
        const gx = s.x + 80;
        return (
          <View key={s.key} style={StyleSheet.absoluteFill} pointerEvents="box-none">
            <Panel style={[styles.side, { left: s.x }]} />
            <Txt
              font="press"
              size={24}
              style={[styles.sideTitle, { left: s.x + 32 }]}
              numberOfLines={1}
            >
              {s.title}
            </Txt>
            <GridBoard
              left={gx}
              top={520}
              size={480}
              frameColor={s.frame}
              labels={{ lettersTop: 468, numbersLeft: gx - 62 }}
              config={{
                C: s.key === 'enemy' ? 16 : 12,
                ships: s.ships,
                ...split(s.shots),
                look: lookFrom(equipped, s.key !== 'enemy'),
              }}
              accessibilityLabel={s.title}
            />
            <View style={[styles.stats, { left: gx + 520 }]}>
              <Txt font="press" size={24} color={A.muted} numberOfLines={1}>
                {s.statsName}
              </Txt>
              <OverStat
                value={String(stats.shots)}
                label={t('arcade.battle.shots')}
                color={A.text}
              />
              <OverStat value={String(stats.hits)} label={t('arcade.battle.hits')} color={A.red} />
              <OverStat
                value={stats.shots === 0 ? '%0' : `%${Math.round(stats.accuracy * 100)}`}
                label={t('arcade.battle.accuracy')}
                color={A.yellow}
              />
            </View>
          </View>
        );
      })}
    </Stage>
  );
}

/** "+50 ⛁" / "−20 ⛁": altın değişimi. */
function GoldDelta({ gold, phone }: { gold: number; phone?: boolean }) {
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
      accessibilityLabel={String(gold)}
    >
      <CoinIcon size={phone ? 16 : 28} />
      <Txt
        font="press"
        size={phone ? M.press.title : 28}
        color={gold > 0 ? A.yellow : A.red}
        shadow={'2px 2px 0px ' + A.bgDeep}
      >
        {/* Sağdan sola dilde de işaret sayının solunda kalsın. */}
        {ltr((gold > 0 ? '+' : '-') + Math.abs(gold))}
      </Txt>
    </View>
  );
}

/** Telefon istatistiği: Press Start değer + VT323 etiket. */
function PhoneStat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Txt font="press" size={M.press.title} color={color} shadow={mShadow(2)}>
        {value}
      </Txt>
      <Txt size={M.vt.small} lh={1} color={A.muted} numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

function OverStat({
  value,
  label,
  color,
  small,
}: {
  value: string;
  label: string;
  color: string;
  small?: boolean;
}) {
  return (
    <View style={{ gap: 6, alignItems: small ? 'center' : undefined }}>
      <Txt font="press" size={small ? 28 : 44} color={color} shadow={`4px 4px 0px ${A.bgDeep}`}>
        {value}
      </Txt>
      <Txt size={small ? 24 : 30} lh={1} color={A.muted}>
        {label}
      </Txt>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
    card: { width: 760, gap: 28, alignItems: 'center', padding: 48, backgroundColor: A.panel },
    cardP: { width: 640, padding: 36, gap: 22 },
    pCol: { position: 'absolute', left: 20, top: 118, width: 680, bottom: 16, gap: 14 },
    pHero: { padding: 24, gap: 14, alignItems: 'center' },
    pActions: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
    pBoards: { flexDirection: 'row', gap: 12 },
    pSide: { flex: 1, padding: 8, gap: 10, alignItems: 'center' },
    pStats: { flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'stretch' },
    stretch: { alignSelf: 'stretch' },
    cornerChip: { position: 'absolute', left: 56, top: 48 },
    hero: {
      position: 'absolute',
      left: 56,
      top: 164,
      width: 1808,
      height: 200,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 48,
    },
    heroText: { gap: 16, flexShrink: 1, flex: 1 },
    scoreBox: { alignItems: 'center', gap: 10, marginHorizontal: 32 },
    heroActions: { gap: 20, width: 420 },
    side: { position: 'absolute', top: 388, width: 888, height: 656 },
    sideTitle: { position: 'absolute', top: 412, width: 820 },
    stats: { position: 'absolute', top: 520, width: 240, gap: 24 },
    // Telefon (css px)
    pCenter: { flexGrow: 1, justifyContent: 'center' },
    pCard: { alignItems: 'center', gap: 16, paddingVertical: 24 },
    pHeroM: { alignItems: 'center', gap: 10 },
    pScore: { flexDirection: 'row', alignItems: 'center', gap: 24 },
    pBoardM: { alignItems: 'center', gap: 12, padding: M.pad },
    pFoot: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
    pFootBtn: { flex: 1 },
    pNotice: { flex: 1, minHeight: 54, justifyContent: 'center' },
  }),
);
