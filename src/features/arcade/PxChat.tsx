import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { cachedSource } from '@/features/game/hooks';
import { isRtl, t, upperLocale } from '@/i18n';
import { services } from '@/services';
import type { Player } from '@/services/auth';
import { CHAT_MAX_LENGTH, ChatError, QUICK_PHRASES, type ChatMessage } from '@/services/chat/types';

import { hoverable, PxButton, PxInput, Txt, useLayout } from './kit';
import { M, MButton, MInput } from './mobile';
import { A, themed } from './theme';

/** Kanaldaki mesajlar (sessize alınanlar hariç). */
export function useChannel(channel: string): readonly ChatMessage[] {
  const source = useMemo(
    () =>
      cachedSource(
        () => services.chat.history(channel),
        (cb) => services.chat.onMessage(channel, cb),
      ),
    [channel],
  );
  return useSyncExternalStore(source.subscribe, source.get, source.get);
}

/** Piksel sohbet: terminal satırları, hızlı ifadeler, sessize alma. */
export function PxChat({
  channel,
  me,
  opponent,
  compact,
}: {
  channel: string;
  me: Player;
  opponent?: Player | null;
  /** Savaş ekranının dar sütunu: hızlı ifadeler tek satır, kısa. */
  compact?: boolean;
}) {
  const messages = useChannel(channel);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | undefined>();
  // Rakip sonradan gelebilir (oda): sessiz durumu rakibe göre okunur, değişiklik burada tutulur.
  const [mutedFor, setMutedFor] = useState<Record<string, boolean>>({});
  const muted = opponent ? (mutedFor[opponent.id] ?? services.chat.isMuted(opponent.id)) : false;
  const scroll = useRef<ScrollView>(null);
  const { phone } = useLayout();

  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: false });
  }, [messages.length]);

  const send = (raw: string) => {
    try {
      services.chat.sendMessage(channel, me, raw);
      setText('');
      setError(undefined);
    } catch (e) {
      setError(
        (e instanceof ChatError
          ? t(`chat.errors.${e.code}`)
          : t('auth.errors.unknown')
        ).toLocaleUpperCase(upperLocale()),
      );
    }
  };

  const toggleMute = () => {
    if (!opponent) return;
    if (muted) services.chat.unmute(opponent.id);
    else services.chat.mute(opponent.id);
    setMutedFor((m) => ({ ...m, [opponent.id]: !muted }));
  };

  if (phone) {
    // Telefon: gerçek css pikseli; hızlı ifadeler ve gönder düğmesi en az 44 px.
    return (
      <View style={styles.root}>
        <ScrollView
          ref={scroll}
          style={styles.list}
          contentContainerStyle={{ gap: 6 }}
          nestedScrollEnabled
          accessibilityLabel={t('chat.title')}
        >
          {messages.length === 0 ? (
            <Txt size={M.vt.body} color={A.muted}>
              {t('chat.empty')}
            </Txt>
          ) : (
            messages.map((m) => (
              <Line
                key={m.id}
                m={m}
                mine={m.kind === 'player' && m.from.id === me.id}
                size={M.vt.body}
              />
            ))
          )}
        </ScrollView>
        {muted && opponent ? (
          <Txt size={M.vt.small} color={A.faded}>
            {t('chat.muted', { name: opponent.displayName })}
          </Txt>
        ) : null}
        <View style={styles.quick}>
          {QUICK_PHRASES.map((q) => (
            <Quick
              key={q}
              phone
              label={t(`chat.quick.${q}`)}
              onPress={() => send(t(`chat.quick.${q}`))}
            />
          ))}
          {opponent ? (
            <Quick
              phone
              label={muted ? t('arcade.chat.unmute') : t('arcade.chat.mute')}
              onPress={toggleMute}
              dim
            />
          ) : null}
        </View>
        <View style={styles.inputRow}>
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
            // Gönderince klavye kapanmasın, odak kutuda kalsın (art arda yazılabilsin).
            submitBehavior="submit"
            blurOnSubmit={false}
            onSubmitEditing={() => send(text)}
            style={{ flex: 1 }}
          />
          <MButton
            accessibilityLabel={t('chat.send')}
            disabled={!text.trim()}
            onPress={() => send(text)}
            style={styles.sendP}
          >
            <Txt
              font="press"
              size={M.press.label}
              color={text.trim() ? A.ink : A.faded}
              aria-hidden
            >
              {isRtl() ? '◀' : '▶'}
            </Txt>
          </MButton>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <ScrollView
        ref={scroll}
        style={styles.list}
        contentContainerStyle={{ gap: 6 }}
        nestedScrollEnabled
        accessibilityLabel={t('chat.title')}
      >
        {messages.length === 0 ? (
          <Txt size={28} color={A.muted}>
            {t('chat.empty')}
          </Txt>
        ) : (
          messages.map((m) => (
            <Line key={m.id} m={m} mine={m.kind === 'player' && m.from.id === me.id} />
          ))
        )}
      </ScrollView>
      {muted && opponent ? (
        <Txt size={26} color={A.faded}>
          {t('chat.muted', { name: opponent.displayName })}
        </Txt>
      ) : null}
      <View style={styles.quick}>
        {(compact ? QUICK_PHRASES.slice(0, 2) : QUICK_PHRASES).map((q) => (
          <Quick key={q} label={t(`chat.quick.${q}`)} onPress={() => send(t(`chat.quick.${q}`))} />
        ))}
        {opponent ? (
          <Quick
            label={muted ? t('arcade.chat.unmute') : t('arcade.chat.mute')}
            onPress={toggleMute}
            dim
          />
        ) : null}
      </View>
      <View style={styles.inputRow}>
        <PxInput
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
          style={{ flex: 1 }}
        />
        <PxButton
          label="▶"
          accessibilityLabel={t('chat.send')}
          size={24}
          disabled={!text.trim()}
          onPress={() => send(text)}
          style={styles.send}
        />
      </View>
    </View>
  );
}

function Line({ m, mine, size = 28 }: { m: ChatMessage; mine: boolean; size?: number }) {
  if (m.kind === 'system') {
    const params = { ...m.params };
    if (params.ship) params.ship = t(`ships.${params.ship as 'galleon'}`);
    return (
      <Txt size={size} color={A.faded}>
        {`* ${t(`chat.system.${m.key}`, params)}`}
      </Txt>
    );
  }
  return (
    <Txt size={size} color={A.text}>
      <Txt size={size} color={mine ? A.yellow : A.cyan}>
        {`${(mine ? t('arcade.battle.logYou') : m.from.displayName).toLocaleUpperCase(upperLocale())}: `}
      </Txt>
      {m.text}
    </Txt>
  );
}

function Quick({
  label,
  onPress,
  dim,
  phone,
}: {
  label: string;
  onPress: () => void;
  dim?: boolean;
  /** Telefon: 44 px dokunma hedefi, basınca iner. */
  phone?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={
        phone
          ? ({ pressed }) => [styles.chip, styles.chipP, pressed && styles.chipPressed]
          : hoverable(styles.chip)
      }
    >
      <Txt
        size={phone ? M.vt.body : 26}
        lh={1}
        color={dim ? A.muted : A.periwinkle}
        numberOfLines={1}
      >
        {label}
      </Txt>
    </Pressable>
  );
}

const styles = themed(() =>
  StyleSheet.create({
    root: { flex: 1, gap: 10, minHeight: 0 },
    list: { flex: 1, minHeight: 60 },
    quick: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      borderWidth: 3,
      borderColor: A.lineDim,
      backgroundColor: A.input,
      paddingVertical: 6,
      paddingHorizontal: 10,
    },
    inputRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    send: { paddingHorizontal: 18, paddingVertical: 18 },
    chipP: { minHeight: M.touch, justifyContent: 'center', paddingHorizontal: 12 },
    chipPressed: { transform: [{ translateY: 2 }], borderColor: A.yellow },
    sendP: { width: 56, paddingHorizontal: 0 },
  }),
);
