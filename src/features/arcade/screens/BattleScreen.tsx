import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { damageReport } from '@/features/battle/log';
import { SHOT_IMPACT_DELAY_MS, shotSoundCues } from '@/features/battle/shotSounds';
import { formatSeconds, useCountdown } from '@/features/game/hooks';
import {
  BOARD_SIZE,
  cellIndex,
  coordLabel,
  FLEET,
  shipCells,
  shotStats,
  type Coord,
  type Placement,
  type ShotRecord,
} from '@/game';
import { ltr, percent, t, upperLocale } from '@/i18n';
import { lookFrom } from '@/features/shop/catalog';
import { vibrate } from '@/services/haptics';
import { playSound, preloadSounds, type SoundName } from '@/services/sound';
import { useWallet } from '@/store/walletStore';
import type { GameSnapshot } from '@/services/transport/types';

import type { GridCell, GridShip } from '../canvas/pixelGrid';
import { ConfirmModal, GameHeader, PxModal } from '../chrome';
import { GridBoard, GridInFlow, PhoneGrid, phoneCell, phoneGridHeight } from '../GridBoard';
import { Chip, Panel, PixelArtView, Stage, Txt, useLayout } from '../kit';
import { fitPress, M, MButton, MIconButton, MPanel, MScreen, Sheet } from '../mobile';
import { PixelIcon } from '../pixelIcons';
import { A, DIM, themed } from '../theme';
import { isTypingTarget, useScreenKeys } from '../useScreenKeys';

/** Savaşta çalan efektler: ekran açılınca önceden yüklenir (ilk atışta gecikme olmasın). */
const SHOT_SOUNDS: readonly SoundName[] = ['cannon', 'splash', 'hit', 'sink'];

// Rakamlar (10) panel kenarına, harfler sıra şeridine değmesin diye ızgara içeride.
const ENEMY = { left: 720, top: 308, size: 620 };
/** Mobil (720 px tuval): düşman 600, kendi filon 300 px. */
const P_ENEMY = 600;
const P_OWN = 330;
const OWN = { left: 120, top: 300, size: 480 };

/* Telefon (css px). */
const P_STRIP_H = 40;
const P_TABS_H = M.hit;
const P_GAP = 10;
/** Alt alan: üst boşluk + birincil düğme (54) + gölge payı (8) + alt boşluk. */
const P_FOOTER_H = M.gap + 54 + 8 + M.gap;

type BoardTab = 'enemy' | 'own';

/**
 * Telefon: büyük tahtanın hücresi. Ekran genişliğini doldurur; kısa ekranda şerit, sekmeler ve
 * ATEŞ düğmesi de görünsün diye küçülür (en az 24 px). Alt bilgi paneli kaydırılarak görülür.
 */
function phoneBattleCell(width: number, height: number, insetsV: number): number {
  const byWidth = phoneCell(width - 2 * M.pad);
  const rest =
    insetsV +
    M.appBar +
    M.border +
    2 * M.pad +
    P_STRIP_H +
    P_TABS_H +
    3 * P_GAP +
    P_FOOTER_H +
    phoneGridHeight(0);
  return Math.max(24, Math.min(byWidth, Math.floor((height - rest) / 10)));
}

/** Konuşma balonu (sohbet). */
const CHAT_ICON = [
  '.#########.',
  '#.........#',
  '#.#######.#',
  '#.........#',
  '#.#####...#',
  '#.........#',
  '.###.#####.',
  '...#.#.....',
  '...##......',
  '...#.......',
] as const;

/** Beyaz bayrak (teslim ol). */
const FLAG_ICON = [
  '##.........',
  '##.######..',
  '##########.',
  '##########.',
  '##.######..',
  '##.........',
  '##.........',
  '##.........',
  '##.........',
  '##.........',
  '##.........',
] as const;

export type BattleScreenProps = {
  snapshot: GameSnapshot;
  onFire: (at: Coord) => void;
  onResign: () => void;
  /** Üst çubuktaki "◀": onaydan sonra teslim olup menüye döner. */
  onLeave?: () => void;
  /** Ortadaki ipucu satırının yerine (bağlantı kopması uyarısı). */
  notice?: ReactNode;
  /** Çevrimiçi sohbet: yatayda sağ sütunda panel, mobilde üst çubuktaki "SOHBET" chip'i. */
  chat?: ReactNode;
};

/** Raunt: tasarımda aynı turda hem sen hem rakip ateş eder (T19 SEN / T19 RAKİP). */
export const roundOf = (turnNumber: number) => Math.ceil(turnNumber / 2);

/** Savaş (tasarım §5.3). */
export function BattleScreen({
  snapshot,
  onFire,
  onResign,
  onLeave,
  notice,
  chat,
}: BattleScreenProps) {
  const [leaving, setLeaving] = useState(false);
  const { portrait, phone } = useLayout();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Telefon: hangi tahta büyük. Kullanıcının seçimi yalnızca o tur geçerli; her yeni turda
  // düşman suları açılır.
  const [pick, setPick] = useState<{ turn: number; tab: BoardTab } | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const { view, turnEndsAt } = snapshot;
  const [cursor, setCursor] = useState<Coord | null>(null);
  const [confirm, setConfirm] = useState(false);
  const mine = view.isMyTurn;

  const fired = useMemo(
    () => new Set(view.opponent.incoming.map((s) => cellIndex(s.at))),
    [view.opponent.incoming],
  );
  // Gönderilen ama sonucu henüz gelmemiş atış (çevrimiçide sunucu onayı ~0,1–0,5 sn). Nişan o
  // karede kilitli kalır, ikinci atış gönderilmez; sonuç uydurulmaz. Sonuç gelince (atış sayısı
  // artınca) ya da sıra değişince kendiliğinden düşer; sunucu reddederse 4 sn sonra serbest kalır.
  const [pending, setPending] = useState<{ at: Coord; n: number } | null>(null);
  const shots = view.opponent.incoming.length;
  const waiting = pending !== null && pending.n === shots && mine;
  useEffect(() => {
    if (!pending) return;
    const id = setTimeout(() => setPending(null), 4000);
    return () => clearTimeout(id);
  }, [pending]);
  const fire = (c: Coord) => {
    if (!mine || waiting || fired.has(cellIndex(c))) return;
    setPending({ at: c, n: shots });
    onFire(c);
  };
  useBattleKeys({ cursor, setCursor, fire, enabled: mine });
  useShotSounds(view.opponent.incoming, view.me.incoming);

  const aim: Coord | null = !mine ? null : waiting ? pending.at : cursor;
  const aimCell: GridCell | null = aim ? [aim.col, aim.row] : null;

  const enemyShips: GridShip[] = (view.opponent.revealedFleet ?? view.opponent.sunk).map((p) =>
    gridShip(
      p,
      view.opponent.sunk.some((s) => s.ship === p.ship),
    ),
  );
  const ownShips: GridShip[] = (view.me.fleet ?? []).map((p) =>
    gridShip(p, view.me.sunk.includes(p.ship)),
  );
  const split = (shots: readonly ShotRecord[]) => ({
    hit: shots.filter((s) => s.result !== 'miss').map((s) => [s.at.col, s.at.row] as const),
    miss: shots.filter((s) => s.result === 'miss').map((s) => [s.at.col, s.at.row] as const),
  });
  const lastTheirs = view.me.incoming.at(-1)?.at;
  const stats = shotStats(view.opponent.incoming);
  const afloat = FLEET.length - view.me.sunk.length;
  const enemyLeft = FLEET.length - view.opponent.sunk.length;
  // Tasarım: batanlar listenin sonuna, üstü çizili.
  const enemyRows = FLEET.map((f) => ({
    ...f,
    sunk: view.opponent.sunk.some((s) => s.ship === f.ship),
  })).sort((a, b) => Number(a.sunk) - Number(b.sunk));

  const header = (
    <GameHeader
      onBack={onLeave ? () => setLeaving(true) : undefined}
      steps={[
        { label: t('arcade.steps.placementDone'), state: 'done' },
        { label: t('arcade.steps.battle'), state: 'active' },
      ]}
      right={
        <>
          <Chip
            label={t('arcade.battle.round', { n: roundOf(view.turnNumber) })}
            color={A.yellow}
          />
          {portrait && chat ? (
            <Chip label={t('arcade.chat.tab')} color={A.cyan} onPress={() => setChatOpen(true)} />
          ) : null}
          <Chip
            label={t('arcade.battle.resign')}
            color={A.muted}
            onPress={() => setConfirm(true)}
          />
        </>
      }
    />
  );
  const strip = (
    <View
      style={[styles.strip, portrait && styles.stripP, !mine && styles.stripIdle]}
      role="status"
      accessibilityLiveRegion="polite"
    >
      <Txt font="press" size={24} color={mine ? A.ink : A.textSoft} style={styles.noShrink}>
        {mine ? t('arcade.battle.yourTurn') : t('arcade.battle.theirTurn')}
      </Txt>
      <TurnClock endsAt={turnEndsAt}>
        {(left) =>
          left !== null ? (
            <View style={[styles.timer, !mine && styles.timerIdle]}>
              <Txt font="press" size={28} color={mine ? A.ink : A.textSoft}>
                {formatSeconds(left)}
              </Txt>
            </View>
          ) : (
            <View />
          )
        }
      </TurnClock>
    </View>
  );
  // Kozmetik: harita/gülle/alev iki ızgarada; gemi boyası yalnız kendi filonda.
  const { equipped } = useWallet();
  const enemyProps = {
    frameColor: A.red,
    highlight: aim,
    config: {
      look: lookFrom(equipped, false),
      C: 16,
      ships: enemyShips,
      ...split(view.opponent.incoming),
      aim: aimCell,
      tint: aimCell,
    },
    onCellPress: fire,
    onCellHover: (c: Coord | null) => setCursor(c),
    disabled: !mine,
    cellLabel: (c: Coord) => enemyCellLabel(c, view.opponent.incoming),
    accessibilityLabel: t('arcade.battle.enemyWaters'),
  };
  const ownConfig = {
    look: lookFrom(equipped, true),
    C: 12,
    ships: ownShips,
    ...split(view.me.incoming),
    last: lastTheirs ? ([lastTheirs.col, lastTheirs.row] as const) : null,
  };
  const modals = (
    <>
      {leaving && onLeave ? (
        <ConfirmModal
          title={t('arcade.nav.leaveTitle')}
          message={t('arcade.nav.leaveMessage')}
          confirm={t('arcade.nav.leaveConfirm')}
          onConfirm={() => {
            setLeaving(false);
            onLeave();
          }}
          onCancel={() => setLeaving(false)}
        />
      ) : null}
      {confirm ? (
        <ConfirmModal
          title={t('arcade.battle.resignTitle')}
          message={t('arcade.battle.resignMessage')}
          confirm={t('arcade.battle.resignConfirm')}
          onConfirm={() => {
            setConfirm(false);
            onResign();
          }}
          onCancel={() => setConfirm(false)}
        />
      ) : null}
      {chatOpen && chat ? (
        phone ? (
          <Sheet full title={t('arcade.chat.tab')} onClose={() => setChatOpen(false)}>
            <View style={{ height: phoneChatHeight(height, insets.top + insets.bottom) }}>
              {chat}
            </View>
          </Sheet>
        ) : (
          <PxModal title={t('arcade.chat.tab')} onClose={() => setChatOpen(false)} width={680}>
            <View style={styles.chatBox}>{chat}</View>
          </PxModal>
        )
      ) : null}
    </>
  );

  if (phone) {
    // Telefon: üst çubuk (tur, sohbet, teslim), sıra şeridi, tahta sekmeleri, ekran genişliğinde
    // tahta, altta küçük öbür tahta + skor + düşman filosu. Dokunuş nişan alır; ATEŞ düğmesi ya
    // da aynı kareye ikinci dokunuş ateş eder (kalın parmakla yanlış atış olmasın).
    const tab: BoardTab = pick && pick.turn === view.turnNumber ? pick.tab : 'enemy';
    const show = (k: BoardTab) => setPick({ turn: view.turnNumber, tab: k });
    const cell = phoneBattleCell(width, height, insets.top + insets.bottom);
    const hudInner = width - 2 * M.pad - 2 * M.border - 2 * 12;
    const mini = phoneCell(Math.floor(hudInner * 0.42), false);
    const target = aim && !fired.has(cellIndex(aim)) ? aim : null;
    // Atıştan sonra nişan kalkar: ATEŞ düğmesi yeniden "HEDEF SEÇ" olur.
    const shoot = (c: Coord) => {
      fire(c);
      setCursor(null);
    };
    const tapCell = (c: Coord) => {
      if (!mine || fired.has(cellIndex(c))) return;
      if (cursor && cursor.row === c.row && cursor.col === c.col) shoot(c);
      else setCursor(c);
    };
    const enemyTab = {
      key: 'enemy' as const,
      label: t('arcade.battle.enemy'),
      count: ltr(enemyLeft + '/' + FLEET.length),
      color: A.red,
    };
    const ownTab = {
      key: 'own' as const,
      label: t('arcade.battle.ownFleet'),
      count: ltr(afloat + '/' + FLEET.length),
      color: A.cyan,
    };
    const tabs = [enemyTab, ownTab];
    // Yazı alanı: sekme − çerçeve (2×3) − dolgu (2×6) − renk işareti (8) − iki boşluk (2×6).
    const tabW = (width - 2 * M.pad - 8) / 2 - 2 * M.border - 12 - 8 - 12;
    const tfs = fitPress(
      tabs.map((x) => x.label + x.count),
      tabW,
    );
    const ownBig = { ...ownConfig, C: 16 };
    const enemyMini = { ...enemyProps.config, aim: null, tint: null };
    const other = tab === 'enemy' ? ownTab : enemyTab;
    const footer = !mine ? null : tab === 'own' ? (
      <MButton
        variant="secondary"
        label={t('arcade.battle.enemyWaters')}
        onPress={() => show('enemy')}
      />
    ) : (
      <MButton
        label={
          target
            ? t('arcade.battle.fireTag', { cell: coordLabel(target) })
            : t('arcade.battle.mobile.pickTarget')
        }
        disabled={!target || waiting}
        onPress={() => target && shoot(target)}
      />
    );
    return (
      <>
        <MScreen
          title={t('arcade.battle.round', { n: roundOf(view.turnNumber) })}
          onBack={onLeave ? () => setLeaving(true) : undefined}
          right={
            <>
              {chat ? (
                <MIconButton label={t('arcade.chat.tab')} onPress={() => setChatOpen(true)}>
                  <PixelIcon rows={CHAT_ICON} color={A.cyan} width={22} height={20} />
                </MIconButton>
              ) : null}
              <MIconButton label={t('arcade.battle.resign')} onPress={() => setConfirm(true)}>
                <PixelIcon rows={FLAG_ICON} color={A.text} width={20} height={20} />
              </MIconButton>
            </>
          }
          dim={DIM.game}
          contentStyle={bs.body}
          footer={footer}
        >
          <View
            style={[bs.strip, !mine && styles.stripIdle]}
            role="status"
            accessibilityLiveRegion="polite"
          >
            <Txt
              font="press"
              size={M.press.label}
              color={mine ? A.ink : A.textSoft}
              numberOfLines={1}
              style={{ flexShrink: 1 }}
            >
              {mine ? t('arcade.battle.yourTurn') : t('arcade.battle.theirTurn')}
            </Txt>
            <TurnClock endsAt={turnEndsAt}>
              {(left) =>
                left !== null ? (
                  <View style={[bs.timer, !mine && styles.timerIdle]}>
                    <Txt font="press" size={M.press.label} color={mine ? A.ink : A.textSoft}>
                      {formatSeconds(left)}
                    </Txt>
                  </View>
                ) : null
              }
            </TurnClock>
          </View>
          {notice}
          <View style={bs.tabs} role="tablist" aria-label={t('arcade.battle.mobile.boards')}>
            {tabs.map((x) => {
              const on = tab === x.key;
              return (
                <Pressable
                  key={x.key}
                  role="tab"
                  aria-selected={on}
                  accessibilityLabel={x.label + ' ' + x.count}
                  onPress={() => show(x.key)}
                  style={({ pressed }) => [bs.tab, on && bs.tabOn, pressed && bs.pressed]}
                >
                  <View style={[bs.tabMark, { backgroundColor: x.color }]} />
                  <Txt
                    font="press"
                    size={tfs}
                    lh={1.3}
                    color={on ? A.ink : A.text}
                    numberOfLines={2}
                    style={{ flexShrink: 1, flexGrow: 1 }}
                  >
                    {x.label}
                  </Txt>
                  <Txt font="press" size={tfs} lh={1.3} color={on ? A.ink : A.muted}>
                    {x.count}
                  </Txt>
                </Pressable>
              );
            })}
          </View>
          {tab === 'enemy' ? (
            <PhoneGrid cell={cell} {...enemyProps} onCellPress={tapCell} />
          ) : (
            <PhoneGrid
              cell={cell}
              frameColor={A.cyan}
              config={ownBig}
              accessibilityLabel={t('arcade.battle.ownFleet')}
            />
          )}
          <MPanel style={bs.hud}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={other.label + ' ' + other.count}
              onPress={() => show(other.key)}
              style={({ pressed }) => [bs.mini, pressed && bs.pressed]}
            >
              <PhoneGrid
                cell={mini}
                labels={false}
                frameColor={other.color}
                config={tab === 'enemy' ? ownConfig : enemyMini}
              />
            </Pressable>
            <View style={bs.hudSide}>
              <View style={styles.between}>
                <PhoneStat
                  value={String(stats.shots)}
                  label={t('arcade.battle.shots')}
                  color={A.text}
                />
                <PhoneStat
                  value={String(stats.hits)}
                  label={t('arcade.battle.hits')}
                  color={A.red}
                />
                <PhoneStat
                  value={percent(stats.shots === 0 ? 0 : stats.accuracy * 100)}
                  label={t('arcade.battle.accuracy')}
                  color={A.yellow}
                />
              </View>
              <View style={{ gap: 2 }} accessibilityLabel={t('arcade.battle.enemy')}>
                {enemyRows.map(({ ship, size, sunk }) => (
                  <View key={ship} style={bs.enemyRow}>
                    <Txt
                      size={M.vt.small}
                      lh={1}
                      color={sunk ? A.faded : A.text}
                      style={[{ flexShrink: 1 }, sunk ? styles.strike : null]}
                      numberOfLines={1}
                    >
                      {t(`ships.${ship}`).toLocaleUpperCase(upperLocale())}
                    </Txt>
                    {sunk ? (
                      <Txt size={M.vt.small} lh={1} color={A.red} aria-hidden>
                        ✕
                      </Txt>
                    ) : (
                      <View style={bs.pips} aria-hidden>
                        {Array.from({ length: size }, (_, i) => (
                          <View key={i} style={bs.pip} />
                        ))}
                      </View>
                    )}
                  </View>
                ))}
              </View>
            </View>
          </MPanel>
        </MScreen>
        {modals}
      </>
    );
  }

  if (portrait) {
    // Mobil (dikey): sıra şeridi, büyük düşman ızgarası; altta kendi filon + skor + düşman listesi.
    return (
      <Stage dim={DIM.game}>
        {header}
        <View style={styles.pCol}>
          {strip}
          {notice}
          <GridInFlow size={P_ENEMY} style={{ alignSelf: 'center' }} {...enemyProps}>
            {aim && !fired.has(cellIndex(aim)) ? <AimTag aim={aim} gridSize={P_ENEMY} /> : null}
          </GridInFlow>
          <Panel style={styles.pBottom}>
            <GridInFlow
              size={P_OWN}
              labels={false}
              frameColor={A.cyan}
              config={ownConfig}
              accessibilityLabel={t('arcade.battle.ownFleet')}
            />
            <View style={styles.pSide}>
              <View style={styles.between}>
                <MiniStat
                  value={String(stats.shots)}
                  label={t('arcade.battle.shots')}
                  color={A.text}
                />
                <MiniStat
                  value={String(stats.hits)}
                  label={t('arcade.battle.hits')}
                  color={A.red}
                />
                <MiniStat
                  value={percent(stats.shots === 0 ? 0 : stats.accuracy * 100)}
                  label={t('arcade.battle.accuracy')}
                  color={A.yellow}
                />
              </View>
              <View style={{ gap: 2 }}>
                {enemyRows.map(({ ship, size, sunk }) => (
                  <View key={ship} style={styles.between}>
                    <Txt
                      size={26}
                      color={sunk ? A.faded : A.text}
                      style={sunk ? styles.strike : undefined}
                      numberOfLines={1}
                    >
                      {t(`ships.${ship}`).toLocaleUpperCase(upperLocale())}
                    </Txt>
                    <Txt size={26} color={sunk ? A.red : A.lineDim} aria-hidden>
                      {sunk ? '✕' : '■'.repeat(size)}
                    </Txt>
                  </View>
                ))}
              </View>
            </View>
          </Panel>
        </View>
        {modals}
      </Stage>
    );
  }

  return (
    <Stage dim={DIM.game}>
      {header}

      {/* Sol: kendi filon + hasar raporu */}
      <Panel style={styles.leftPanel} />
      <Txt font="press" size={24} style={styles.ownTitle}>
        {t('arcade.battle.ownFleet')}
      </Txt>
      <Txt font="press" size={24} align="right" color={A.yellow} style={styles.afloat}>
        {ltr(`${afloat}/${FLEET.length}`)}
      </Txt>
      <GridBoard
        {...OWN}
        frameColor={A.cyan}
        labels={{ lettersTop: 248, numbersLeft: OWN.left - 62 }}
        config={ownConfig}
        accessibilityLabel={t('arcade.battle.ownFleet')}
      />
      {/* Kendi gemilerinin durumu: resim + can kareleri (kırmızı = isabet). Yazı yok. */}
      <View style={styles.damage}>
        {damageReport(view).map((d) => (
          <View
            key={d.ship}
            style={styles.healthRow}
            accessibilityLabel={`${t(`ships.${d.ship}`)}: ${d.hits}/${d.size}`}
          >
            <View style={[styles.healthArt, d.hits === d.size && { opacity: 0.35 }]}>
              <PixelArtView art={d.ship} width={d.size * 24} height={24} />
            </View>
            <View style={styles.pips}>
              {Array.from({ length: d.size }, (_, i) => (
                <View key={i} style={[styles.pip, i < d.hits && styles.pipHit]} />
              ))}
            </View>
          </View>
        ))}
      </View>

      {/* Orta: sıra şeridi + düşman suları */}
      <Panel style={styles.centerPanel} />
      {strip}
      <GridBoard
        {...ENEMY}
        labels={{ lettersTop: 266, numbersLeft: ENEMY.left - 62 }}
        {...enemyProps}
      >
        {aim && !fired.has(cellIndex(aim)) ? <AimTag aim={aim} gridSize={ENEMY.size} /> : null}
      </GridBoard>
      {notice ? <View style={styles.hint}>{notice}</View> : null}

      {/* Sağ: istatistik, düşman, seyir defteri */}
      <View style={styles.rightCol}>
        <Panel style={styles.statsPanel}>
          <Stat value={String(stats.shots)} label={t('arcade.battle.shots')} color={A.text} />
          <Stat value={String(stats.hits)} label={t('arcade.battle.hits')} color={A.red} />
          <Stat
            value={percent(stats.shots === 0 ? 0 : stats.accuracy * 100)}
            label={t('arcade.battle.accuracy')}
            color={A.yellow}
          />
        </Panel>
        <Panel style={[styles.enemyPanel, !chat && { flex: 1 }]}>
          <View style={styles.between}>
            <Txt font="press" size={24} accessibilityRole="header">
              {t('arcade.battle.enemy')}
            </Txt>
            <Txt font="press" size={24} color={A.yellow}>
              {ltr(`${enemyLeft}/${FLEET.length}`)}
            </Txt>
          </View>
          {/* Düşman filosu: gemi resmi + boy kareleri; batan soluk ve kırmızı ✕. */}
          {enemyRows.map(({ ship, size, sunk }) => (
            <View
              key={ship}
              style={[styles.enemyRow, chat ? styles.enemyRowC : styles.enemyRowFill]}
              accessibilityLabel={`${t(`ships.${ship}`)}${sunk ? ' — ' + t('arcade.how.marks.sunk') : ''}`}
            >
              <View style={[styles.enemyArt, sunk && { opacity: 0.3 }]}>
                <PixelArtView art={ship} width={size * (chat ? 28 : 46)} height={chat ? 28 : 46} />
                {sunk ? <View style={styles.sunkLine} /> : null}
              </View>
              {sunk ? (
                <Txt font="press" size={24} color={A.red}>
                  ✕
                </Txt>
              ) : (
                <View style={styles.pips}>
                  {Array.from({ length: size }, (_, i) => (
                    <View key={i} style={[styles.pip, styles.pipEnemy]} />
                  ))}
                </View>
              )}
            </View>
          ))}
        </Panel>
        {chat ? <Panel style={styles.chatPanel}>{chat}</Panel> : null}
      </View>

      {modals}
    </Stage>
  );
}

/**
 * Tur saati: saniyede dört kez yenilenen sayaç yalnızca bu küçük parçayı yeniden çizer
 * (eskiden tüm savaş ekranı, iki tahta ve 100 hücre düğmesiyle birlikte render oluyordu).
 */
function TurnClock({
  endsAt,
  children,
}: {
  endsAt: number | null;
  children: (left: number | null) => ReactNode;
}) {
  const left = useCountdown(endsAt);
  return children(left);
}

function gridShip(p: Placement, sunk: boolean): GridShip {
  return [
    p.origin.col,
    p.origin.row,
    shipCells(p).length,
    p.orientation === 'vertical' ? 1 : 0,
    sunk ? 's' : '',
    p.ship,
  ];
}

function enemyCellLabel(c: Coord, shots: readonly ShotRecord[]): string {
  const s = shots.find((x) => x.at.row === c.row && x.at.col === c.col);
  const cell = coordLabel(c);
  if (!s) return t('arcade.battle.fireAt', { cell });
  return s.result === 'miss' ? t('board.cell.miss', { cell }) : t('board.cell.hit', { cell });
}

/** Nişangahın yanındaki kırmızı etiket: "E5 ATEŞ!" (sağda yer yoksa solda). */
function AimTag({ aim, gridSize }: { aim: Coord; gridSize: number }) {
  const cell = gridSize / BOARD_SIZE;
  const width = 236;
  const right = (aim.col + 1) * cell + 8;
  const x = right + width > gridSize + 40 ? aim.col * cell - width - 8 : right;
  return (
    <View pointerEvents="none" style={[styles.aimTag, { left: x, top: aim.row * cell + 10 }]}>
      <Txt font="press" size={24} color={A.ink} numberOfLines={1}>
        {t('arcade.battle.fireTag', { cell: coordLabel(aim) })}
      </Txt>
    </View>
  );
}

function Stat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={styles.stat}>
      <Txt font="press" size={44} color={color} shadow={`4px 4px 0px ${A.bgDeep}`}>
        {value}
      </Txt>
      <Txt size={30} lh={1} color={A.muted}>
        {label}
      </Txt>
    </View>
  );
}

/** Telefon sohbet penceresinde sohbetin yüksekliği: başlık ve boşluklar dışında kalan alan. */
function phoneChatHeight(height: number, insetsV: number): number {
  return Math.max(240, height - insetsV - 8 - (M.touch + 26) - 2 * M.pad);
}

/** Telefon istatistiği: Press Start değer + VT323 etiket. */
function PhoneStat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Txt font="press" size={M.press.label} color={color}>
        {value}
      </Txt>
      <Txt size={M.vt.small} lh={1} color={A.muted} numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

function MiniStat({ value, label, color }: { value: string; label: string; color: string }) {
  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      <Txt font="press" size={26} color={color}>
        {value}
      </Txt>
      <Txt size={24} lh={1} color={A.muted}>
        {label}
      </Txt>
    </View>
  );
}

/**
 * Atış sesleri (süre dolunca otomatik atış dahil), karar: features/battle/shotSounds.
 * Kendi atışım: top + gülle düşünce (~0.38 sn, ızgara efektiyle aynı an) sıçrama/patlama/batma.
 * Rakibin atışı: ıska sessiz, isabet/batışta yalnızca patlama. İlk çizimdeki mevcut atışlar
 * çalınmaz. Çalma beklenmez (playSound anında döner); efektler ekran açılınca önceden yüklenir.
 */
function useShotSounds(mineShots: readonly ShotRecord[], theirShots: readonly ShotRecord[]) {
  const seen = useRef<[number, number] | null>(null);
  useEffect(() => {
    preloadSounds(SHOT_SOUNDS);
  }, []);
  useEffect(() => {
    const prev = seen.current;
    seen.current = [mineShots.length, theirShots.length];
    if (!prev) return;
    const fresh = [
      ...mineShots.slice(prev[0]).map((s) => ['me', s] as const),
      ...theirShots.slice(prev[1]).map((s) => ['them', s] as const),
    ];
    fresh.forEach(([actor, s]) => {
      shotSoundCues(actor, s.result).forEach((c) => playSound(c.name, c.delayMs));
      // Telefonda isabet/batışta kısa titreşim (gülle düştüğü an).
      if (s.result !== 'miss')
        setTimeout(() => vibrate(s.result === 'sunk' ? 'sink' : 'hit'), SHOT_IMPACT_DELAY_MS);
    });
  }, [mineShots, theirShots]);
}

/** Web: ok tuşları nişan, Enter/Boşluk ateş. */
function useBattleKeys({
  cursor,
  setCursor,
  fire,
  enabled,
}: {
  cursor: Coord | null;
  setCursor: (c: Coord) => void;
  fire: (c: Coord) => void;
  enabled: boolean;
}) {
  // Yalnızca bu oyun ekranı odaktayken (yığında kalan eski bir oyun tuşları yakalamasın).
  useScreenKeys((e: KeyboardEvent) => {
    if (isTypingTarget(e)) return;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const m = moves[e.key];
    const clamp = (v: number) => Math.max(0, Math.min(BOARD_SIZE - 1, v));
    if (m)
      setCursor(
        cursor
          ? { row: clamp(cursor.row + m[0]), col: clamp(cursor.col + m[1]) }
          : { row: 4, col: 4 },
      );
    else if ((e.key === 'Enter' || e.key === ' ') && cursor) fire(cursor);
    else return;
    e.preventDefault();
  }, enabled);
}

const styles = themed(() =>
  StyleSheet.create({
    leftPanel: { position: 'absolute', left: 56, top: 164, width: 576, height: 880 },
    ownTitle: { position: 'absolute', left: OWN.left, top: 184, width: 300 },
    afloat: { position: 'absolute', left: OWN.left + OWN.size - 200, top: 182, width: 200 },
    damage: {
      position: 'absolute',
      left: 96,
      top: 820,
      width: 500,
      flexDirection: 'row',
      flexWrap: 'wrap',
      rowGap: 18,
      columnGap: 20,
    },
    healthRow: { width: 244, flexDirection: 'row', alignItems: 'center', gap: 10 },
    healthArt: { width: 124 },
    pips: { flexDirection: 'row', gap: 4 },
    pip: { width: 16, height: 16, backgroundColor: A.lineDim, borderWidth: 2, borderColor: A.line },
    pipHit: { backgroundColor: A.red, borderColor: A.redHi },
    pipEnemy: { backgroundColor: A.input },
    enemyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 10,
      borderTopWidth: 2,
      borderColor: A.lineDim,
    },
    // Sohbetsiz: satırlar paneli doldurur. (flex: 1 üstüne flex: 0 yazmak RN-web'de
    // flex-basis: 0% bırakıp satırları ezer; bu yüzden yalnızca burada.)
    enemyRowFill: { flex: 1 },
    enemyRowC: { paddingVertical: 6 },
    enemyArt: { justifyContent: 'center' },
    sunkLine: { position: 'absolute', left: -6, right: -6, height: 4, backgroundColor: A.red },
    chatPanel: { flex: 1, paddingVertical: 20, paddingHorizontal: 24 },
    centerPanel: { position: 'absolute', left: 656, top: 164, width: 720, height: 880 },
    strip: {
      position: 'absolute',
      left: ENEMY.left,
      top: 184,
      width: ENEMY.size,
      height: 72,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 20,
      overflow: 'hidden',
      backgroundColor: A.yellow,
      borderWidth: 4,
      borderColor: A.yellowHi,
      boxShadow: `0px 6px 0px ${A.orangeSh}`,
    },
    stripIdle: {
      backgroundColor: A.slot,
      borderColor: A.faded,
      boxShadow: `0px 6px 0px ${A.lineDim}`,
    },
    noShrink: { flexShrink: 0 },
    timer: {
      flexShrink: 0,
      backgroundColor: 'rgba(26,10,42,0.15)',
      paddingVertical: 4,
      paddingHorizontal: 12,
    },
    timerIdle: { backgroundColor: 'rgba(3,3,12,0.35)' },
    hint: { position: 'absolute', left: ENEMY.left, top: 964, width: ENEMY.size },
    aimTag: {
      position: 'absolute',
      backgroundColor: A.red,
      borderWidth: 4,
      borderColor: A.redHi,
      paddingVertical: 8,
      paddingHorizontal: 12,
      boxShadow: `4px 4px 0px ${A.bgDeep}`,
    },
    rightCol: { position: 'absolute', left: 1400, top: 164, width: 464, height: 880, gap: 16 },
    statsPanel: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingVertical: 20,
      paddingHorizontal: 24,
    },
    stat: { alignItems: 'center', gap: 8 },
    enemyPanel: { gap: 8, paddingVertical: 20, paddingHorizontal: 24 },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    strike: { textDecorationLine: 'line-through' },

    logList: { gap: 8 },
    pCol: { position: 'absolute', left: 20, top: 118, width: 680, bottom: 16, gap: 10 },
    stripP: { position: 'relative', left: 0, top: 0, width: 680, height: 64 },
    pBottom: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', padding: 10 },
    pSide: { flex: 1, gap: 12, paddingTop: 4, paddingLeft: 18, paddingRight: 6 },
    chatBox: { height: 760 },
  }),
);

/** Telefon stilleri (css px). */
const bs = themed(() =>
  StyleSheet.create({
    body: { gap: P_GAP },
    strip: {
      height: P_STRIP_H,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 12,
      backgroundColor: A.yellow,
      borderWidth: M.border,
      borderColor: A.yellowHi,
      boxShadow: `0px 4px 0px ${A.orangeSh}`,
    },
    timer: {
      flexShrink: 0,
      backgroundColor: 'rgba(26,10,42,0.15)',
      paddingVertical: 4,
      paddingHorizontal: 8,
    },
    tabs: { flexDirection: 'row', gap: 8, height: P_TABS_H },
    tab: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 6,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    tabOn: {
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 4px 0px ${A.orangeSh}`,
    },
    /** Hangi tahta: düşman kırmızı, kendi filon camgöbeği (çerçeve renkleri). */
    tabMark: { width: 8, height: 8 },
    pressed: { transform: [{ translateY: 2 }], boxShadow: 'none' },
    hud: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, padding: 12 },
    mini: { minWidth: M.touch, minHeight: M.touch },
    hudSide: { flex: 1, minWidth: 0, gap: 10 },
    enemyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      minHeight: 18,
    },
    pips: { flexDirection: 'row', gap: 2 },
    pip: { width: 7, height: 7, backgroundColor: A.lineDim },
  }),
);
