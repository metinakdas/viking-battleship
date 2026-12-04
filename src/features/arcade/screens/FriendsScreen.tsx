import { useEffect, useRef, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { t, upperLocale } from '@/i18n';

import { Panel, PxButton, PxInput, Txt, hoverable, useLayout } from '../kit';
import { A, themed } from '../theme';
import { InfoStage, Title } from './InfoScreens';

const up = (s: string) => s.toLocaleUpperCase(upperLocale());

export type FriendStatus = 'online' | 'in_game' | 'offline';

export type FriendItem = {
  readonly id: string;
  readonly friendshipId: string;
  readonly name: string;
  readonly status: FriendStatus;
  readonly unread: number;
};

export type DirectMessage = {
  readonly id: number;
  readonly mine: boolean;
  readonly text: string;
};

export type FriendsModel = {
  /** offline: sunucu yok; guest: misafir; ready: liste hazır. */
  readonly state: 'offline' | 'guest' | 'ready';
  readonly friends: readonly FriendItem[];
  readonly incoming: readonly FriendItem[];
  readonly outgoing: readonly FriendItem[];
  readonly blocked: readonly FriendItem[];
  readonly selected: FriendItem | null;
  readonly messages: readonly DirectMessage[];
  readonly addName: string;
  readonly addError?: string;
  readonly addInfo?: string;
  readonly draft: string;
  readonly sendError?: string;
  readonly busy: boolean;
};

export type FriendsActions = {
  onBack: () => void;
  onProfile: () => void;
  onAddName: (v: string) => void;
  onAdd: () => void;
  onSelect: (id: string) => void;
  onAccept: (friendshipId: string) => void;
  onDecline: (friendshipId: string) => void;
  /** İsteği geri al / dostluktan çıkar / engeli kaldır. */
  onRemove: (userId: string) => void;
  onBlock: (userId: string) => void;
  onDraft: (v: string) => void;
  onSend: () => void;
};

/**
 * Dostlar: solda dost ekleme, istekler ve dost listesi (çevrimiçi durumuyla); sağda seçili dostla
 * kalıcı özel mesajlaşma. Misafir ve sunucusuz sürümde bilgilendirme gösterir.
 */
export function FriendsScreen({
  model,
  actions,
}: {
  model: FriendsModel;
  actions: FriendsActions;
}) {
  const { portrait } = useLayout();

  if (model.state !== 'ready') {
    return (
      <InfoStage onBack={actions.onBack}>
        <Panel style={portrait ? styles.panelP : styles.notice}>
          <Title>{t('arcade.friends.title')}</Title>
          <Txt size={36} color={A.textSoft}>
            {model.state === 'guest'
              ? t('arcade.friends.guestOnly')
              : t('arcade.friends.offlineBackend')}
          </Txt>
          {model.state === 'guest' ? (
            <PxButton label={t('arcade.friends.toProfile')} onPress={actions.onProfile} />
          ) : null}
        </Panel>
      </InfoStage>
    );
  }

  const left = (
    <Panel style={portrait ? styles.panelP : styles.left}>
      <Title>{t('arcade.friends.title')}</Title>
      <View style={styles.addRow}>
        <PxInput
          label={t('arcade.friends.add')}
          placeholder={t('arcade.friends.addPlaceholder')}
          value={model.addName}
          onChangeText={actions.onAddName}
          maxLength={16}
          autoCapitalize="none"
          autoCorrect={false}
          error={model.addError}
          returnKeyType="send"
          onSubmitEditing={actions.onAdd}
          style={{ flex: 1 }}
        />
        <PxButton
          label="+"
          accessibilityLabel={t('arcade.friends.addSubmit')}
          size={28}
          disabled={model.busy || !model.addName.trim()}
          onPress={actions.onAdd}
          style={styles.addBtn}
        />
      </View>
      {model.addInfo ? (
        <Txt size={30} color={A.cyan} role="status">
          {model.addInfo}
        </Txt>
      ) : null}

      <ScrollView style={portrait ? undefined : { flex: 1 }} contentContainerStyle={{ gap: 18 }}>
        {model.incoming.length > 0 ? (
          <Section title={t('arcade.friends.incoming')}>
            {model.incoming.map((f) => (
              <View key={f.id} style={styles.row}>
                <Txt font="press" size={24} color={A.text} numberOfLines={1} style={{ flex: 1 }}>
                  {up(f.name)}
                </Txt>
                <SmallButton
                  label={t('arcade.friends.accept')}
                  onPress={() => actions.onAccept(f.friendshipId)}
                />
                <SmallButton
                  label={t('arcade.friends.decline')}
                  dim
                  onPress={() => actions.onDecline(f.friendshipId)}
                />
              </View>
            ))}
          </Section>
        ) : null}

        <Section title={t('arcade.friends.list')}>
          {model.friends.length === 0 ? (
            <Txt size={30} color={A.muted}>
              {t('arcade.friends.empty')}
            </Txt>
          ) : (
            model.friends.map((f) => (
              <FriendRow
                key={f.id}
                item={f}
                selected={model.selected?.id === f.id}
                onPress={() => actions.onSelect(f.id)}
              />
            ))
          )}
        </Section>

        {model.outgoing.length > 0 ? (
          <Section title={t('arcade.friends.outgoing')}>
            {model.outgoing.map((f) => (
              <View key={f.id} style={styles.row}>
                <Txt size={32} color={A.textSoft} numberOfLines={1} style={{ flex: 1 }}>
                  {up(f.name)}
                </Txt>
                <SmallButton
                  label={t('arcade.friends.cancel')}
                  dim
                  onPress={() => actions.onRemove(f.id)}
                />
              </View>
            ))}
          </Section>
        ) : null}

        {model.blocked.length > 0 ? (
          <Section title={t('arcade.friends.blocked')}>
            {model.blocked.map((f) => (
              <View key={f.id} style={styles.row}>
                <Txt size={32} color={A.faded} numberOfLines={1} style={{ flex: 1 }}>
                  {up(f.name)}
                </Txt>
                <SmallButton
                  label={t('arcade.friends.unblock')}
                  dim
                  onPress={() => actions.onRemove(f.id)}
                />
              </View>
            ))}
          </Section>
        ) : null}
      </ScrollView>
    </Panel>
  );

  const right = (
    <Panel style={portrait ? [styles.panelP, { minHeight: 700 }] : styles.right}>
      {model.selected ? (
        <Conversation model={model} actions={actions} friend={model.selected} />
      ) : (
        <Txt size={34} color={A.muted}>
          {t('arcade.friends.pick')}
        </Txt>
      )}
    </Panel>
  );

  return (
    <InfoStage onBack={actions.onBack}>
      {left}
      {right}
    </InfoStage>
  );
}

function Conversation({
  model,
  actions,
  friend,
}: {
  model: FriendsModel;
  actions: FriendsActions;
  friend: FriendItem;
}) {
  const scroll = useRef<ScrollView>(null);
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: false });
  }, [model.messages.length]);

  return (
    <>
      <View style={styles.row}>
        <View style={{ flex: 1, gap: 6 }}>
          <Txt font="press" size={28} color={A.yellow} numberOfLines={1} accessibilityRole="header">
            {t('arcade.friends.chatWith', { name: up(friend.name) })}
          </Txt>
          <StatusText status={friend.status} />
        </View>
        <SmallButton
          label={t('arcade.friends.remove')}
          dim
          onPress={() => actions.onRemove(friend.id)}
        />
        <SmallButton
          label={t('arcade.friends.block')}
          dim
          onPress={() => actions.onBlock(friend.id)}
        />
      </View>
      <ScrollView
        ref={scroll}
        style={styles.messages}
        contentContainerStyle={{ gap: 8 }}
        accessibilityLabel={t('arcade.friends.chatWith', { name: friend.name })}
      >
        {model.messages.length === 0 ? (
          <Txt size={30} color={A.muted}>
            {t('arcade.friends.noMessages')}
          </Txt>
        ) : (
          model.messages.map((m) => (
            <Txt key={m.id} size={30} color={A.text}>
              <Txt size={30} color={m.mine ? A.yellow : A.cyan}>
                {`${m.mine ? t('arcade.battle.logYou') : up(friend.name)}: `}
              </Txt>
              {m.text}
            </Txt>
          ))
        )}
      </ScrollView>
      <View style={styles.addRow}>
        <PxInput
          label={t('chat.placeholder')}
          placeholder={t('arcade.chat.placeholder')}
          value={model.draft}
          onChangeText={actions.onDraft}
          maxLength={500}
          error={model.sendError}
          returnKeyType="send"
          onSubmitEditing={actions.onSend}
          style={{ flex: 1 }}
        />
        <PxButton
          label="▶"
          accessibilityLabel={t('chat.send')}
          size={24}
          disabled={model.busy || !model.draft.trim()}
          onPress={actions.onSend}
          style={styles.addBtn}
        />
      </View>
    </>
  );
}

function FriendRow({
  item,
  selected,
  onPress,
}: {
  item: FriendItem;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.name}
      aria-selected={selected}
      onPress={onPress}
      style={hoverable([styles.friend, selected && styles.friendOn])}
    >
      <View style={{ flex: 1, gap: 4 }}>
        <Txt font="press" size={24} color={selected ? A.yellow : A.text} numberOfLines={1}>
          {up(item.name)}
        </Txt>
        <StatusText status={item.status} />
      </View>
      {item.unread > 0 ? (
        <Txt font="press" size={20} color={A.ink} style={styles.badge}>
          {t('arcade.friends.unread', { n: item.unread })}
        </Txt>
      ) : null}
    </Pressable>
  );
}

function StatusText({ status }: { status: FriendStatus }) {
  const color = status === 'online' ? A.cyan : status === 'in_game' ? A.yellow : A.faded;
  const label =
    status === 'online'
      ? t('arcade.friends.online')
      : status === 'in_game'
        ? t('arcade.friends.inGame')
        : t('arcade.friends.offline');
  return (
    <Txt size={28} color={color}>
      {`● ${label}`}
    </Txt>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <Txt font="press" size={24} color={A.muted} accessibilityRole="header">
        {title}
      </Txt>
      {children}
    </View>
  );
}

function SmallButton({
  label,
  onPress,
  dim,
}: {
  label: string;
  onPress: () => void;
  dim?: boolean;
}) {
  return (
    <PxButton
      label={label}
      variant={dim ? 'secondary' : 'primary'}
      size={20}
      onPress={onPress}
      style={styles.small}
    />
  );
}

const styles = themed(() =>
  StyleSheet.create({
    notice: {
      position: 'absolute',
      left: 360,
      top: 300,
      width: 1200,
      padding: 48,
      gap: 28,
    },
    panelP: { padding: 24, gap: 16 },
    left: {
      position: 'absolute',
      left: 56,
      top: 164,
      width: 760,
      height: 880,
      padding: 40,
      gap: 18,
    },
    right: {
      position: 'absolute',
      left: 840,
      top: 164,
      width: 1024,
      height: 880,
      padding: 40,
      gap: 18,
    },
    addRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    addBtn: { paddingHorizontal: 20, paddingVertical: 18 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    friend: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 14,
      borderWidth: 4,
      borderColor: 'transparent',
    },
    friendOn: { borderColor: A.yellow, backgroundColor: 'rgba(255,210,63,0.08)' },
    badge: { backgroundColor: A.yellow, paddingHorizontal: 8, paddingVertical: 4 },
    messages: {
      flex: 1,
      minHeight: 200,
      borderWidth: 4,
      borderColor: A.lineDim,
      backgroundColor: A.input,
      padding: 16,
    },
    small: { paddingHorizontal: 12, paddingVertical: 10 },
  }),
);
