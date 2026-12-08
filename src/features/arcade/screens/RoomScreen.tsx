import * as Clipboard from 'expo-clipboard';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, Share, StyleSheet, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { TURN_SECONDS_OPTIONS, type GameSettings } from '@/game';
import { t, upperLocale } from '@/i18n';
import { services } from '@/services';
import type { Player } from '@/services/auth';
import { CHAT_MAX_LENGTH, ChatError, QUICK_PHRASES, type ChatMessage } from '@/services/chat/types';
import { RoomError, type Room, type RoomPlayer } from '@/services/room/types';

import { GameHeader, PxSwitch } from '../chrome';
import {
  Chip,
  Panel,
  PixelArtView,
  PxButton,
  Stage,
  Txt,
  useBlink,
  useLayout,
  hoverable,
} from '../kit';
import {
  M,
  MButton,
  MGearButton,
  MInput,
  MLabel,
  MPanel,
  MScreen,
  fitPress,
  mShadow,
  mTitleShadow,
} from '../mobile';
import { PxChat, useChannel } from '../PxChat';
import { A, DIM, titleShadow, themed } from '../theme';
import { ChatBubble, SendButton } from './FriendsScreen';

const up = (s: string) => s.toLocaleUpperCase(upperLocale());

/** Oda bekleme salonu: kod + link, iki kaptan, hazır/başlat | oda ayarları + sohbet. */
export function RoomScreen({ room, me, onLeave }: { room: Room; me: Player; onLeave: () => void }) {
  const isHost = room.hostId === me.id;
  const { portrait, phone } = useLayout();
  const mine = room.players.find((p) => p.player.id === me.id);
  const other = room.players.find((p) => p.player.id !== me.id) ?? null;
  const allReady = room.players.length === 2 && room.players.every((p) => p.ready);
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null);

  // Sunucudaki odada işlemler ağ üzerinden yanıtlanır; hata yine aynı yerde gösterilir.
  const act = (fn: () => unknown) => {
    void (async () => {
      try {
        await fn();
        setNotice(null);
      } catch (e) {
        setNotice({
          text: up(e instanceof RoomError ? t(`room.errors.${e.code}`) : t('auth.errors.unknown')),
          error: true,
        });
      }
    })();
  };
  const patch = (p: Partial<GameSettings>) =>
    act(() => services.rooms.updateSettings(room.code, me.id, p));

  // Kopyalanan şey düğmenin üstünde kısa süre "KOPYALANDI ✓" olarak görünür.
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const copy = async (what: 'code' | 'link') => {
    await Clipboard.setStringAsync(what === 'code' ? room.code : room.url);
    setCopied(what);
    setTimeout(() => setCopied((c) => (c === what ? null : c)), 1800);
  };
  /** WhatsApp: hazır davet mesajıyla sohbet seçimi açılır (web: yeni sekme, telefonda uygulama). */
  const whatsapp = () => {
    const text =
      t('room.shareText', { url: room.url }) + ' · ' + t('arcade.room.code') + ': ' + room.code;
    void Linking.openURL('https://wa.me/?text=' + encodeURIComponent(text));
  };
  const share = async () => {
    const message = t('room.shareText', { url: room.url });
    if (Platform.OS === 'web') {
      const nav = typeof navigator !== 'undefined' ? navigator : undefined;
      if (nav?.share) {
        try {
          await nav.share({ title: t('app.title'), text: message, url: room.url });
          return;
        } catch {
          // Kullanıcı vazgeçti ya da desteklenmiyor: panoya kopyala.
        }
      }
      await Clipboard.setStringAsync(room.url);
      setNotice({ text: up(t('room.linkCopied')) });
      return;
    }
    await Share.share({ message, url: room.url });
  };

  // Telefon: mobil uygulama düzeni. Hazır/başlat altta sabit; geri oku odadan ayrılır.
  if (phone) {
    const turnOptions = TURN_SECONDS_OPTIONS.map((n) => ({
      value: String(n),
      label: n === 0 ? t('arcade.room.unlimited') : t('arcade.room.seconds', { n }),
    }));
    return (
      <MScreen
        title={t('arcade.room.chip', { code: room.code })}
        onBack={onLeave}
        backLabel={t('arcade.room.leave')}
        right={<MGearButton />}
        dim={DIM.game}
        // Sohbete yazarken alttaki düğmeler kutuyu örtmesin.
        footerHidesOnKeyboard
        footer={
          <>
            {notice?.error ? (
              <Txt size={M.vt.small} color={A.red} accessibilityLiveRegion="polite">
                {notice.text}
              </Txt>
            ) : null}
            <View style={ps.btnRow}>
              <MButton
                label={mine?.ready ? t('arcade.room.unready') : t('arcade.room.ready')}
                variant={mine?.ready ? 'secondary' : 'primary'}
                onPress={() => act(() => services.rooms.setReady(room.code, me.id, !mine?.ready))}
                style={ps.flex}
                fit
              />
              {isHost ? (
                <MButton
                  label={t('arcade.room.start')}
                  disabled={!allReady}
                  onPress={() => act(() => services.rooms.startGame(room.code, me.id))}
                  style={ps.flex}
                  fit
                />
              ) : null}
            </View>
          </>
        }
      >
        {/* Davet bileti: kod + link, ikisi de tek dokunuşla kopyalanır (simge ✓ olur). */}
        <MPanel style={ps.ticket}>
          <MLabel>{t('arcade.room.code')}</MLabel>
          <View style={ps.codeRow}>
            <Txt
              font="press"
              size={32}
              ls={4}
              lh={1.3}
              color={A.yellow}
              shadow={mTitleShadow()}
              selectable
              numberOfLines={1}
              accessibilityLabel={`${t('room.code')}: ${room.code.split('').join(' ')}`}
              style={ps.code}
            >
              {room.code}
            </Txt>
            <PhoneIconAction
              label={t('arcade.room.copyCode')}
              done={copied === 'code'}
              onPress={() => void copy('code')}
            />
          </View>
          <View style={ps.linkRow}>
            <LinkIcon />
            <Txt size={M.vt.body} color={A.textSoft} numberOfLines={1} selectable style={ps.link}>
              {room.url.replace(/^https?:\/\//, '')}
            </Txt>
            <PhoneIconAction
              label={t('arcade.room.copyLink')}
              done={copied === 'link'}
              onPress={() => void copy('link')}
            />
          </View>
        </MPanel>
        <View style={ps.btnRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('arcade.room.whatsapp')}
            onPress={whatsapp}
            style={({ pressed }) => [ps.wa, pressed && ps.waPressed]}
          >
            <WhatsAppIcon size={24} />
            <Txt font="press" size={M.press.label} color="#ffffff">
              WHATSAPP
            </Txt>
          </Pressable>
          <PhoneIconAction
            label={t('arcade.room.share')}
            onPress={() => void share()}
            icon="share"
            big
          />
        </View>
        {notice && !notice.error ? (
          <Txt size={M.vt.body} color={A.cyan} role="status">
            {notice.text}
          </Txt>
        ) : null}

        <MPanel>
          <MLabel>{t('arcade.room.mobile.players')}</MLabel>
          <View style={ps.btnRow}>
            {[mine ?? null, other].map((rp, i) => (
              <SlotPhone
                key={rp?.player.id ?? `empty-${i}`}
                entry={rp}
                isHost={rp?.player.id === room.hostId}
                canKick={isHost && rp !== null && rp.player.id !== me.id}
                onKick={() =>
                  rp && act(() => services.rooms.kickPlayer(room.code, me.id, rp.player.id))
                }
              />
            ))}
          </View>
        </MPanel>

        <MPanel>
          <MLabel>{t('arcade.room.settings')}</MLabel>
          <PhoneOptions
            label={up(t('room.extraShot'))}
            enabled={isHost}
            value={room.settings.extraShotOnHit ? 'on' : 'off'}
            options={[
              { value: 'on', label: t('arcade.settings.on') },
              { value: 'off', label: t('arcade.settings.off') },
            ]}
            onChange={(v) => patch({ extraShotOnHit: v === 'on' })}
          />
          <PhoneOptions
            label={up(t('room.turnTime'))}
            enabled={isHost}
            value={String(room.settings.turnSeconds)}
            options={turnOptions}
            onChange={(v) => patch({ turnSeconds: Number(v) })}
          />
          <PhoneOptions
            label={up(t('room.timeout'))}
            enabled={isHost}
            value={room.settings.timeoutPolicy}
            options={[
              { value: 'randomShot', label: up(t('room.randomShot')) },
              { value: 'skipTurn', label: up(t('room.skipTurn')) },
            ]}
            onChange={(v) => patch({ timeoutPolicy: v as GameSettings['timeoutPolicy'] })}
          />
          {isHost ? null : (
            <Txt size={M.vt.small} color={A.muted}>
              {up(t('room.onlyHost'))}
            </Txt>
          )}
        </MPanel>

        <MPanel>
          <MLabel>{t('arcade.chat.tab')}</MLabel>
          <RoomChatPhone channel={room.code} me={me} opponent={other?.player ?? null} />
        </MPanel>

        <MButton label={t('arcade.room.leave')} variant="danger" onPress={onLeave} />
      </MScreen>
    );
  }

  const body = (
    <>
      <Panel style={portrait ? styles.leftP : styles.left}>
        {/* Davet bileti: kod + link, ikisi de tek dokunuşla kopyalanır (simge ✓ olur). */}
        <View style={styles.ticket}>
          <View style={styles.codeRow}>
            <View style={{ gap: 6 }}>
              <Txt font="press" size={24} color={A.muted}>
                {t('arcade.room.code')}
              </Txt>
              <Txt
                font="press"
                size={portrait ? 48 : 64}
                ls={portrait ? 8 : 12}
                color={A.yellow}
                shadow={titleShadow(5).textShadow}
                selectable
                accessibilityLabel={`${t('room.code')}: ${room.code.split('').join(' ')}`}
              >
                {room.code}
              </Txt>
            </View>
            <IconAction
              label={t('arcade.room.copyCode')}
              done={copied === 'code'}
              onPress={() => void copy('code')}
            />
          </View>
          <View style={styles.linkRow}>
            <LinkIcon />
            <Txt size={30} color={A.textSoft} numberOfLines={1} selectable style={styles.url}>
              {room.url.replace(/^https?:\/\//, '')}
            </Txt>
            <IconAction
              label={t('arcade.room.copyLink')}
              done={copied === 'link'}
              onPress={() => void copy('link')}
              small
            />
          </View>
        </View>
        <View style={styles.row}>
          <PxButton
            accessibilityLabel={t('arcade.room.whatsapp')}
            onPress={whatsapp}
            style={[styles.waBtn, { flex: 1 }]}
          >
            <View style={styles.waInner}>
              <WhatsAppIcon />
              <Txt font="press" size={24} color="#ffffff">
                WHATSAPP
              </Txt>
            </View>
          </PxButton>
          <IconAction label={t('arcade.room.share')} onPress={share} icon="share" />
        </View>
        {notice?.error ? (
          <Txt size={30} color={A.red} accessibilityLiveRegion="polite">
            {notice.text}
          </Txt>
        ) : null}

        <View style={styles.row}>
          {[mine ?? null, other].map((rp, i) => (
            <Slot
              key={rp?.player.id ?? `empty-${i}`}
              entry={rp}
              isHost={rp?.player.id === room.hostId}
              canKick={isHost && rp !== null && rp.player.id !== me.id}
              onKick={() =>
                rp && act(() => services.rooms.kickPlayer(room.code, me.id, rp.player.id))
              }
            />
          ))}
        </View>

        <View style={{ flex: 1 }} />
        <View style={styles.row}>
          <PxButton
            label={mine?.ready ? t('arcade.room.unready') : t('arcade.room.ready')}
            variant={mine?.ready ? 'secondary' : 'primary'}
            size={24}
            onPress={() => act(() => services.rooms.setReady(room.code, me.id, !mine?.ready))}
            style={{ flex: 1 }}
          />
          {isHost ? (
            <PxButton
              label={t('arcade.room.start')}
              size={24}
              disabled={!allReady}
              onPress={() => act(() => services.rooms.startGame(room.code, me.id))}
              style={{ flex: 1 }}
            />
          ) : null}
        </View>
        <View style={styles.between}>
          <View style={{ flex: 1 }} />
          <Pressable accessibilityRole="button" onPress={onLeave} hitSlop={8}>
            <Txt size={34} color={A.pink}>
              {t('arcade.room.leave')}
            </Txt>
          </Pressable>
        </View>
      </Panel>

      <Panel style={portrait ? styles.rightP : styles.right}>
        <Txt font="press" size={24} accessibilityRole="header">
          {t('arcade.room.settings')}
        </Txt>
        <PxSwitch
          label={up(t('room.extraShot'))}
          value={room.settings.extraShotOnHit}
          disabled={!isHost}
          onChange={(v) => (isHost ? patch({ extraShotOnHit: v }) : undefined)}
        />
        <Options
          label={up(t('room.turnTime'))}
          enabled={isHost}
          value={String(room.settings.turnSeconds)}
          options={TURN_SECONDS_OPTIONS.map((n) => ({
            value: String(n),
            label: n === 0 ? t('arcade.room.unlimited') : t('arcade.room.seconds', { n }),
          }))}
          onChange={(v) => patch({ turnSeconds: Number(v) })}
        />
        <Options
          label={up(t('room.timeout'))}
          enabled={isHost}
          value={room.settings.timeoutPolicy}
          options={[
            { value: 'randomShot', label: up(t('room.randomShot')) },
            { value: 'skipTurn', label: up(t('room.skipTurn')) },
          ]}
          onChange={(v) => patch({ timeoutPolicy: v as GameSettings['timeoutPolicy'] })}
        />
        {isHost ? null : (
          <Txt size={28} color={A.faded}>
            {up(t('room.onlyHost'))}
          </Txt>
        )}
        <View style={styles.divider} />
        <Txt font="press" size={24} accessibilityRole="header">
          {t('arcade.chat.tab')}
        </Txt>
        <View style={portrait ? styles.chatP : { flex: 1 }}>
          <PxChat channel={room.code} me={me} opponent={other?.player ?? null} />
        </View>
      </Panel>
    </>
  );

  return (
    <Stage dim={DIM.game}>
      <GameHeader
        right={<Chip label={t('arcade.room.chip', { code: room.code })} color={A.cyan} />}
      />
      {/* Mobil: iki panel alt alta, kaydırılabilir. */}
      {portrait ? (
        <ScrollView style={styles.pScroll} contentContainerStyle={{ gap: 14, paddingBottom: 16 }}>
          {body}
        </ScrollView>
      ) : (
        body
      )}
    </Stage>
  );
}

/** Kare simge düğmesi: kopyala (iki üst üste kâğıt), paylaş (kutudan çıkan ok); başarıda ✓. */
function IconAction({
  label,
  onPress,
  done,
  small,
  icon = 'copy',
}: {
  label: string;
  onPress: () => void;
  done?: boolean;
  small?: boolean;
  icon?: 'copy' | 'share';
}) {
  const box = small ? 52 : 72;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={done ? t('arcade.room.copied') : label}
      onPress={onPress}
      style={hoverable([styles.iconAct, { width: box, height: box }, done && styles.iconDone])}
    >
      <PixelGlyph kind={done ? 'check' : icon} size={small ? 26 : 34} />
    </Pressable>
  );
}

const GLYPHS = {
  // 8×8 piksel; her satır bir dizi
  copy: [
    '..######',
    '..#....#',
    '###....#',
    '#.#....#',
    '#.######',
    '#......#',
    '#......#',
    '########',
  ],
  share: [
    '...##...',
    '..####..',
    '.#.##.#.',
    '...##...',
    '#..##..#',
    '#......#',
    '#......#',
    '########',
  ],
  check: [
    '........',
    '.......#',
    '......##',
    '#....##.',
    '##..##..',
    '.####...',
    '..##....',
    '........',
  ],
  link: [
    '..##....',
    '.#..#...',
    '.#..#...',
    '..####..',
    '...#..#.',
    '...#..#.',
    '....##..',
    '........',
  ],
} as const;

function PixelGlyph({
  kind,
  size,
  color,
}: {
  kind: keyof typeof GLYPHS;
  size: number;
  color?: string;
}) {
  const c = color ?? (kind === 'check' ? '#1f9d55' : A.text);
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 8 8"
      {...({ shapeRendering: 'crispEdges' } as Record<string, string>)}
    >
      {GLYPHS[kind].flatMap((row, y) =>
        [...row].map((ch, x) =>
          ch === '#' ? <Rect key={x + '-' + y} x={x} y={y} width={1} height={1} fill={c} /> : null,
        ),
      )}
    </Svg>
  );
}

function LinkIcon() {
  return <PixelGlyph kind="link" size={26} color={A.muted} />;
}

/** Piksel WhatsApp simgesi: yeşil konuşma balonu + beyaz telefon. */
function WhatsAppIcon({ size = 34 }: { size?: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 17 17"
      {...({ shapeRendering: 'crispEdges' } as Record<string, string>)}
    >
      <Rect x={4} y={1} width={9} height={1} fill="#ffffff" />
      <Rect x={2} y={2} width={13} height={2} fill="#ffffff" />
      <Rect x={1} y={4} width={15} height={8} fill="#ffffff" />
      <Rect x={2} y={12} width={13} height={2} fill="#ffffff" />
      <Rect x={1} y={14} width={4} height={2} fill="#ffffff" />
      <Rect x={4} y={14} width={9} height={1} fill="#ffffff" />
      <Path d="M6 5h2v2H7v1l2 2h1V9h2v2l-1 1H9L5 8V6z" fill="#128c4a" />
    </Svg>
  );
}

function Options({
  label,
  enabled,
  value,
  options,
  onChange,
}: {
  label: string;
  enabled: boolean;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  return (
    <View style={{ gap: 10 }}>
      <Txt size={32} lh={1}>
        {label}
      </Txt>
      <View style={styles.options} role="radiogroup" aria-label={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              role="radio"
              aria-checked={on}
              aria-disabled={!enabled}
              disabled={!enabled}
              onPress={() => onChange(o.value)}
              style={hoverable([
                styles.opt,
                on && styles.optOn,
                !enabled && !on && { opacity: 0.5 },
              ])}
            >
              <Txt size={30} lh={1} color={on ? A.ink : A.text}>
                {o.label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Slot({
  entry,
  isHost,
  canKick,
  onKick,
}: {
  entry: RoomPlayer | null;
  isHost: boolean;
  canKick: boolean;
  onKick: () => void;
}) {
  const blink = useBlink(600, !entry);
  if (!entry) {
    return (
      <View style={[styles.slot, styles.slotEmpty]}>
        <Txt font="press" size={24} align="center" color={blink ? A.muted : A.faded}>
          {t('arcade.room.waiting')}
        </Txt>
      </View>
    );
  }
  const { player, ready } = entry;
  return (
    <View style={[styles.slot, ready && { borderColor: A.yellow }]}>
      <PixelArtView art="emblem" width={64} height={56} />
      {/* Uzun adlar (16 harf) tek satıra sığmaz: iki satıra iner, kesilmez. */}
      <Txt font="press" size={24} align="center" numberOfLines={2}>
        {up(player.displayName)}
      </Txt>
      {/* Misafir hesap etiketi burada gösterilmez: odadaki "misafir" (ikinci oyuncu) sanılıyordu. */}
      {isHost ? (
        <View style={styles.tags}>
          <Tag label={t('arcade.room.host')} color={A.yellow} />
        </View>
      ) : null}
      <Txt size={32} color={ready ? A.yellow : A.muted}>
        {ready ? t('arcade.room.isReady') : t('arcade.room.notReady')}
      </Txt>
      {canKick ? (
        <Pressable accessibilityRole="button" onPress={onKick} hitSlop={8}>
          <Txt size={30} color={A.red}>
            {t('arcade.room.kick')}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

function Tag({ label, color }: { label: string; color: string }) {
  return (
    <View style={[styles.tag, { borderColor: color }]}>
      <Txt size={26} lh={1} color={color}>
        {label}
      </Txt>
    </View>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    ticket: {
      gap: 16,
      padding: 20,
      borderWidth: 4,
      borderStyle: 'dashed',
      borderColor: A.line,
      backgroundColor: A.input,
    },
    codeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 16,
    },
    iconAct: {
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 4,
      borderColor: A.line,
      backgroundColor: A.panel,
      boxShadow: `0px 4px 0px ${A.bgDeep}`,
    },
    iconDone: { borderColor: '#1f9d55' },
    copyBtn: { paddingHorizontal: 16, minWidth: 220 },
    url: { flex: 1, writingDirection: 'ltr' },
    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingTop: 14,
      borderTopWidth: 3,
      borderColor: A.lineDim,
    },
    linkBox: {
      flex: 1,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderWidth: 4,
      borderColor: A.lineDim,
      backgroundColor: A.input,
    },
    waBtn: {
      backgroundColor: '#25d366',
      borderColor: '#7dffb0',
      boxShadow: '0px 8px 0px #128c4a, 0px 14px 0px ' + A.bgDeep,
    },
    waInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14 },
    pScroll: { position: 'absolute', left: 20, top: 118, width: 680, bottom: 0 },
    leftP: { padding: 24, gap: 18 },
    rightP: { padding: 24, gap: 16 },
    chatP: { height: 520 },
    left: {
      position: 'absolute',
      left: 56,
      top: 164,
      width: 880,
      height: 880,
      padding: 32,
      gap: 14,
    },
    right: {
      position: 'absolute',
      left: 960,
      top: 164,
      width: 904,
      height: 880,
      padding: 40,
      gap: 20,
    },
    codeBlock: { gap: 12 },
    row: { flexDirection: 'row', gap: 16 },
    between: { flexDirection: 'row', alignItems: 'center', gap: 16 },
    slot: {
      flex: 1,
      height: 224,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      borderWidth: 4,
      borderColor: A.line,
      backgroundColor: A.input,
      padding: 16,
    },
    slotEmpty: { borderStyle: 'dashed', borderColor: A.lineDim },
    tags: { flexDirection: 'row', gap: 8 },
    tag: { borderWidth: 3, paddingVertical: 4, paddingHorizontal: 8 },
    options: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
    opt: {
      borderWidth: 4,
      borderColor: A.line,
      backgroundColor: A.input,
      paddingVertical: 10,
      paddingHorizontal: 16,
    },
    optOn: { backgroundColor: A.yellow, borderColor: A.yellowHi },
    divider: { height: 4, backgroundColor: A.lineDim },
  }),
);

/* ───────────── Telefon ───────────── */

/** Telefon simge düğmesi (kopyala/paylaş): 48 px kare, başarıda ✓. */
function PhoneIconAction({
  label,
  onPress,
  done,
  big,
  icon = 'copy',
}: {
  label: string;
  onPress: () => void;
  done?: boolean;
  /** WhatsApp düğmesinin yanında: düğme boyu (54). */
  big?: boolean;
  icon?: 'copy' | 'share';
}) {
  const box = big ? 54 : M.hit;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={done ? t('arcade.room.copied') : label}
      onPress={onPress}
      style={({ pressed }) => [
        ps.iconAct,
        { width: box, height: box },
        done && ps.iconDone,
        pressed && ps.pressed,
      ]}
    >
      <PixelGlyph kind={done ? 'check' : icon} size={big ? 24 : 20} />
    </Pressable>
  );
}

/**
 * Oda ayarı seçenekleri (radyo): en çok 3 seçenek tek satırda, fazlası sarar. Kurucu değilse
 * seçili olan sarı kalır, diğerleri düz soluk renkte (saydamlık yok) ve dokunulmaz.
 */
function PhoneOptions({
  label,
  enabled,
  value,
  options,
  onChange,
}: {
  label: string;
  enabled: boolean;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
}) {
  const wrap = options.length > 3;
  return (
    <View style={ps.field}>
      <Txt size={M.vt.body} lh={1} color={A.text}>
        {label}
      </Txt>
      <View style={ps.options} role="radiogroup" aria-label={label}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              role="radio"
              aria-checked={on}
              aria-disabled={!enabled}
              disabled={!enabled}
              accessibilityLabel={o.label}
              onPress={() => onChange(o.value)}
              style={({ pressed }) => [
                ps.opt,
                wrap ? ps.optWrap : ps.flex,
                on && ps.optOn,
                !enabled && !on && ps.optOff,
                pressed && enabled && ps.pressed,
              ]}
            >
              <Txt
                size={M.vt.body}
                lh={1}
                align="center"
                color={on ? A.ink : enabled ? A.text : A.muted}
              >
                {o.label}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function SlotPhone({
  entry,
  isHost,
  canKick,
  onKick,
}: {
  entry: RoomPlayer | null;
  isHost: boolean;
  canKick: boolean;
  onKick: () => void;
}) {
  const blink = useBlink(600, !entry);
  const [w, setW] = useState(0);
  if (!entry) {
    const label = t('arcade.room.waiting');
    return (
      <View style={[ps.slot, ps.slotEmpty]} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
        <Txt
          font="press"
          size={fitPress(label.split(' '), w - 24, 12, 8)}
          lh={1.5}
          align="center"
          color={blink ? A.muted : A.faded}
        >
          {label}
        </Txt>
        <Txt size={M.vt.small} lh={1} align="center" color={A.muted}>
          {t('arcade.room.waitingHint')}
        </Txt>
      </View>
    );
  }
  const { player, ready } = entry;
  return (
    <View
      style={[ps.slot, ready && { borderColor: A.yellow }]}
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
    >
      <PixelArtView art="emblem" width={48} height={42} />
      <Txt
        font="press"
        size={fitPress(up(player.displayName).split(' '), w - 24, 12, 8)}
        lh={1.4}
        align="center"
        numberOfLines={2}
      >
        {up(player.displayName)}
      </Txt>
      <View style={ps.tags}>
        {isHost ? <PhoneTag label={t('arcade.room.host')} color={A.yellow} /> : null}
      </View>
      <Txt size={M.vt.body} lh={1} color={ready ? A.yellow : A.muted}>
        {ready ? t('arcade.room.isReady') : t('arcade.room.notReady')}
      </Txt>
      {canKick ? (
        <Pressable
          accessibilityRole="button"
          onPress={onKick}
          style={({ pressed }) => [ps.kick, pressed && ps.pressed]}
        >
          <Txt size={M.vt.body} lh={1} color={A.red}>
            {t('arcade.room.kick')}
          </Txt>
        </Pressable>
      ) : null}
    </View>
  );
}

function PhoneTag({ label, color }: { label: string; color: string }) {
  return (
    <View style={[ps.tag, { borderColor: color }]}>
      <Txt size={M.vt.small} lh={1} color={color === A.yellow ? A.text : color}>
        {label}
      </Txt>
    </View>
  );
}

/** Oda sohbeti (telefon): balonlar, hızlı ifadeler (yatay kayar), sessize alma, mesaj kutusu. */
function RoomChatPhone({
  channel,
  me,
  opponent,
}: {
  channel: string;
  me: Player;
  opponent: Player | null;
}) {
  const messages = useChannel(channel);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [muted, setMuted] = useState(() => (opponent ? services.chat.isMuted(opponent.id) : false));
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: false });
  }, [messages.length]);

  const send = (raw: string) => {
    try {
      services.chat.sendMessage(channel, me, raw);
      setText('');
      setError(undefined);
    } catch (e) {
      setError(up(e instanceof ChatError ? t(`chat.errors.${e.code}`) : t('auth.errors.unknown')));
    }
  };
  const toggleMute = () => {
    if (!opponent) return;
    if (muted) services.chat.unmute(opponent.id);
    else services.chat.mute(opponent.id);
    setMuted(!muted);
  };

  return (
    <View style={ps.chat}>
      <ScrollView
        ref={scroll}
        style={ps.chatList}
        contentContainerStyle={ps.chatBody}
        nestedScrollEnabled
        accessibilityLabel={t('chat.title')}
      >
        {messages.length === 0 ? (
          <Txt size={M.vt.body} color={A.muted}>
            {t('chat.empty')}
          </Txt>
        ) : (
          messages.map((m) => <PhoneLine key={m.id} m={m} me={me} />)
        )}
      </ScrollView>
      {muted && opponent ? (
        <Txt size={M.vt.small} color={A.muted}>
          {t('chat.muted', { name: opponent.displayName })}
        </Txt>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={ps.quickStrip}
        contentContainerStyle={ps.quickBody}
        keyboardShouldPersistTaps="handled"
      >
        {QUICK_PHRASES.map((q) => (
          <QuickPhone
            key={q}
            label={t(`chat.quick.${q}`)}
            onPress={() => send(t(`chat.quick.${q}`))}
          />
        ))}
        {opponent ? (
          <QuickPhone
            label={muted ? t('arcade.chat.unmute') : t('arcade.chat.mute')}
            onPress={toggleMute}
            dim
          />
        ) : null}
      </ScrollView>
      <View style={ps.inputRow}>
        <MInput
          label={t('chat.placeholder')}
          placeholder={t('arcade.chat.placeholder')}
          value={text}
          onChangeText={(v) => {
            setText(v);
            setError(undefined);
          }}
          maxLength={CHAT_MAX_LENGTH}
          error={error}
          returnKeyType="send"
          submitBehavior="submit"
          blurOnSubmit={false}
          onSubmitEditing={() => send(text)}
          style={ps.flex}
        />
        <SendButton disabled={!text.trim()} onPress={() => send(text)} />
      </View>
    </View>
  );
}

function PhoneLine({ m, me }: { m: ChatMessage; me: Player }) {
  if (m.kind === 'system') {
    const params = { ...m.params };
    if (params.ship) params.ship = t(`ships.${params.ship as 'galleon'}`);
    return (
      <Txt size={M.vt.small} lh={1.05} align="center" color={A.muted}>
        {`* ${t(`chat.system.${m.key}`, params)}`}
      </Txt>
    );
  }
  const mine = m.from.id === me.id;
  return <ChatBubble mine={mine} text={m.text} from={mine ? undefined : up(m.from.displayName)} />;
}

function QuickPhone({
  label,
  onPress,
  dim,
}: {
  label: string;
  onPress: () => void;
  dim?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [ps.quick, pressed && ps.pressed]}
    >
      <Txt size={M.vt.body} lh={1} color={dim ? A.muted : A.periwinkle} numberOfLines={1}>
        {label}
      </Txt>
    </Pressable>
  );
}

const ps = themed(() =>
  StyleSheet.create({
    flex: { flex: 1, minWidth: 0 },
    btnRow: { flexDirection: 'row', gap: 10 },
    ticket: { borderStyle: 'dashed' },
    codeRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    code: { flex: 1, minWidth: 0, writingDirection: 'ltr' },
    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingTop: 12,
      borderTopWidth: 2,
      borderColor: A.lineDim,
    },
    // Adres her dilde soldan sağa okunur (Arapçada 'room/ABC123/alan' diye ters çıkıyordu).
    link: { flex: 1, minWidth: 0, writingDirection: 'ltr' },
    iconAct: {
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
      boxShadow: `0px 3px 0px ${A.bgDeep}`,
    },
    iconDone: { borderColor: '#1f9d55' },
    pressed: { transform: [{ translateY: 2 }], boxShadow: 'none', borderColor: A.yellow },
    wa: {
      flex: 1,
      minHeight: 54,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      backgroundColor: '#25d366',
      borderWidth: M.border,
      borderColor: '#7dffb0',
      boxShadow: `0px 5px 0px #128c4a, 0px 8px 0px ${A.bgDeep}`,
      marginBottom: 8,
    },
    waPressed: { transform: [{ translateY: 4 }], boxShadow: 'none' },
    slot: {
      flex: 1,
      minWidth: 0,
      minHeight: 168,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      padding: 10,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    slotEmpty: { borderStyle: 'dashed', borderColor: A.lineDim },
    tags: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 6 },
    tag: { borderWidth: 2, paddingVertical: 3, paddingHorizontal: 6 },
    kick: {
      minHeight: M.touch,
      alignSelf: 'stretch',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: A.red,
      paddingHorizontal: 6,
    },
    field: { gap: 8 },
    options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    opt: {
      minHeight: M.hit,
      paddingHorizontal: 6,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    optWrap: { flexGrow: 1, flexBasis: '30%' },
    optOn: {
      backgroundColor: A.yellow,
      borderColor: A.yellowHi,
      boxShadow: `0px 3px 0px ${A.orangeSh}`,
    },
    optOff: { backgroundColor: A.slot, borderColor: A.lineDim },
    chat: { gap: 10 },
    chatList: {
      height: 220,
      borderWidth: M.border,
      borderColor: A.lineDim,
      backgroundColor: A.input,
    },
    chatBody: { padding: 10, gap: 8, flexGrow: 1, justifyContent: 'flex-end' },
    quickStrip: { flexGrow: 0 },
    quickBody: { gap: 8, paddingBottom: 3 },
    quick: {
      minHeight: M.touch,
      justifyContent: 'center',
      paddingHorizontal: 12,
      borderWidth: M.border,
      borderColor: A.lineDim,
      backgroundColor: A.input,
      boxShadow: mShadow(2),
    },
    inputRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  }),
);
