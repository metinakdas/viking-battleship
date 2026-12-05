import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type TextInput,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isRtl, t, upperLocale } from '@/i18n';

import { Panel, PxButton, PxInput, Txt, hoverable, useLayout } from '../kit';
import {
  AppBar,
  M,
  MButton,
  MCoinChip,
  MGearButton,
  MIconButton,
  MInput,
  MLabel,
  MPanel,
  MScreen,
  MTitle,
  Sheet,
  dirProps,
  mShadow,
  mTitleShadow,
} from '../mobile';
import { NightSeaBackground } from '../NightSeaBackground';
import { CHEVRON_ICON, PixelIcon } from '../pixelIcons';
import { A, DIM, FONT, themed } from '../theme';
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
  /** Telefon: konuşma sayfasından listeye dön (seçimi kaldır). */
  onDeselect?: () => void;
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
  const { portrait, phone } = useLayout();

  // Telefon: liste ve konuşma ayrı sayfalar (mobil sohbet uygulaması gibi).
  if (phone) return <FriendsPhone model={model} actions={actions} />;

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

/* ───────────── Telefon ───────────── */

/** "⋮" seçenekler simgesi (dost menüsü). */
const MORE_ICON = ['##', '##', '..', '##', '##', '..', '##', '##'] as const;
/** Gönder üçgeni. */
const SEND_ICON = [
  '#......',
  '###....',
  '#####..',
  '#######',
  '#####..',
  '###....',
  '#......',
] as const;

/** Durum noktası: çevrimiçi camgöbeği, oyunda sarı, çevrimdışı soluk. */
const statusColor = (s: FriendStatus) =>
  s === 'online' ? A.cyan : s === 'in_game' ? A.yellow : A.faded;
const statusLabel = (s: FriendStatus) =>
  s === 'online'
    ? t('arcade.friends.online')
    : s === 'in_game'
      ? t('arcade.friends.inGame')
      : t('arcade.friends.offline');

function FriendsPhone({ model, actions }: { model: FriendsModel; actions: FriendsActions }) {
  if (model.state === 'ready' && model.selected) {
    return <ConversationPhone model={model} actions={actions} friend={model.selected} />;
  }
  return (
    <MScreen
      title={t('arcade.friends.title')}
      onBack={actions.onBack}
      right={
        <>
          <MCoinChip />
          <MGearButton />
        </>
      }
      dim={DIM.game}
    >
      {model.state !== 'ready' ? (
        <MPanel>
          <MTitle>{t('arcade.friends.title')}</MTitle>
          <Txt size={M.vt.body} color={A.textSoft}>
            {model.state === 'guest'
              ? t('arcade.friends.guestOnly')
              : t('arcade.friends.offlineBackend')}
          </Txt>
          {model.state === 'guest' ? (
            <MButton label={t('arcade.friends.toProfile')} onPress={actions.onProfile} />
          ) : null}
        </MPanel>
      ) : (
        <FriendLists model={model} actions={actions} />
      )}
    </MScreen>
  );
}

function FriendLists({ model, actions }: { model: FriendsModel; actions: FriendsActions }) {
  const canAdd = !model.busy && Boolean(model.addName.trim());
  return (
    <>
      <MPanel>
        <MLabel>{t('arcade.friends.add')}</MLabel>
        <View style={ps.inputRow}>
          <MInput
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
            style={ps.flex}
          />
          <MButton
            label="+"
            size={M.press.title}
            accessibilityLabel={t('arcade.friends.addSubmit')}
            disabled={!canAdd}
            onPress={actions.onAdd}
            style={ps.squareBtn}
          />
        </View>
        {model.addInfo ? (
          <Txt size={M.vt.body} color={A.cyan} role="status">
            {model.addInfo}
          </Txt>
        ) : null}
      </MPanel>

      {model.incoming.length > 0 ? (
        <PhoneSection title={t('arcade.friends.incoming')} count={model.incoming.length}>
          {model.incoming.map((f) => (
            <View key={f.id} style={ps.card}>
              <Txt font="press" size={M.press.label} lh={1.4} numberOfLines={1}>
                {up(f.name)}
              </Txt>
              <View style={ps.btnRow}>
                <MButton
                  label={t('arcade.friends.accept')}
                  onPress={() => actions.onAccept(f.friendshipId)}
                  style={ps.flex}
                />
                <MButton
                  label={t('arcade.friends.decline')}
                  variant="secondary"
                  onPress={() => actions.onDecline(f.friendshipId)}
                  style={ps.flex}
                />
              </View>
            </View>
          ))}
        </PhoneSection>
      ) : null}

      <PhoneSection title={t('arcade.friends.list')} count={model.friends.length}>
        {model.friends.length === 0 ? (
          <Txt size={M.vt.body} color={A.textSoft}>
            {t('arcade.friends.empty')}
          </Txt>
        ) : (
          model.friends.map((f) => (
            <FriendRowPhone key={f.id} item={f} onPress={() => actions.onSelect(f.id)} />
          ))
        )}
      </PhoneSection>

      {model.outgoing.length > 0 ? (
        <PhoneSection title={t('arcade.friends.outgoing')} count={model.outgoing.length}>
          {model.outgoing.map((f) => (
            <View key={f.id} style={ps.card}>
              <Txt size={M.vt.body} color={A.textSoft} numberOfLines={1}>
                {up(f.name)}
              </Txt>
              <MButton
                label={t('arcade.friends.cancel')}
                variant="secondary"
                onPress={() => actions.onRemove(f.id)}
              />
            </View>
          ))}
        </PhoneSection>
      ) : null}

      {model.blocked.length > 0 ? (
        <PhoneSection title={t('arcade.friends.blocked')} count={model.blocked.length}>
          {model.blocked.map((f) => (
            <View key={f.id} style={ps.card}>
              <Txt size={M.vt.body} color={A.muted} numberOfLines={1}>
                {up(f.name)}
              </Txt>
              <MButton
                label={t('arcade.friends.unblock')}
                variant="secondary"
                onPress={() => actions.onRemove(f.id)}
              />
            </View>
          ))}
        </PhoneSection>
      ) : null}
    </>
  );
}

function PhoneSection({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <MPanel>
      <View style={ps.sectionHead}>
        <View style={ps.flex}>
          <MLabel>{title}</MLabel>
        </View>
        {count > 0 ? (
          <Txt font="press" size={M.press.label} color={A.muted}>
            {String(count)}
          </Txt>
        ) : null}
      </View>
      {children}
    </MPanel>
  );
}

/** Dost satırı: durum noktası, ad, durum, okunmamış rozeti; dokununca konuşma sayfası açılır. */
function FriendRowPhone({ item, onPress }: { item: FriendItem; onPress: () => void }) {
  const color = statusColor(item.status);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${item.name}, ${statusLabel(item.status)}${
        item.unread > 0 ? ', ' + t('arcade.friends.unread', { n: item.unread }) : ''
      }`}
      onPress={onPress}
      style={({ pressed }) => [ps.friend, pressed && ps.pressed]}
    >
      <View style={[ps.dot, { backgroundColor: color }]} />
      <View style={ps.friendText}>
        <Txt font="press" size={M.press.label} lh={1.4} numberOfLines={1}>
          {up(item.name)}
        </Txt>
        <Txt size={M.vt.small} lh={1.05} color={item.status === 'offline' ? A.muted : color}>
          {statusLabel(item.status)}
        </Txt>
      </View>
      {item.unread > 0 ? (
        <View style={ps.badge}>
          <Txt font="press" size={M.press.tiny} lh={1.3} color={A.ink}>
            {t('arcade.friends.unread', { n: item.unread })}
          </Txt>
        </View>
      ) : null}
      <PixelIcon rows={CHEVRON_ICON} color={A.muted} width={10} height={14} flip={isRtl()} />
    </Pressable>
  );
}

/* Görünür alan (web): klavye açılınca küçülür. Konuşma sayfası bu kutuya oturur, böylece mesaj
   kutusu klavyenin hemen üstünde, başlık en üstte kalır. */
const viewportSource = {
  subscribe(cb: () => void) {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!vv) return () => {};
    vv.addEventListener('resize', cb);
    vv.addEventListener('scroll', cb);
    return () => {
      vv.removeEventListener('resize', cb);
      vv.removeEventListener('scroll', cb);
    };
  },
  get(): string {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    return vv ? `${Math.round(vv.offsetTop)}|${Math.round(vv.height)}` : '';
  },
};

function useVisualViewport(): { top: number; height: number } | null {
  const snap = useSyncExternalStore(viewportSource.subscribe, viewportSource.get, () => '');
  if (Platform.OS !== 'web' || !snap) return null;
  const [top = 0, height = 0] = snap.split('|').map(Number);
  return { top, height };
}

/**
 * Telefon konuşma sayfası: tam ekran (sekme çubuğunun üstünde), üstte geri + dost adı + durum,
 * ortada mesaj balonları (benimkiler sonda, sarı), altta klavyenin üstünde duran mesaj kutusu.
 * Dostluktan çıkar / engelle "⋮" menüsünde.
 */
function ConversationPhone({
  model,
  actions,
  friend,
}: {
  model: FriendsModel;
  actions: FriendsActions;
  friend: FriendItem;
}) {
  const { rotate } = useLayout();
  const insets = useSafeAreaInsets();
  const vv = useVisualViewport();
  const scroll = useRef<ScrollView>(null);
  const input = useRef<TextInput>(null);
  const [menu, setMenu] = useState(false);
  const close = () => actions.onDeselect?.();
  const vvHeight = vv?.height ?? 0;
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: false });
  }, [model.messages.length, vvHeight]);

  // Telefon yan çevrilince uyarı ekranı üstte kalsın; konuşma durumu üst bileşende korunur.
  if (rotate) return null;

  const canSend = !model.busy && Boolean(model.draft.trim());
  const send = () => {
    if (!canSend) return;
    actions.onSend();
    // Gönder tuşuna dokunmak klavyeyi kapatmasın.
    input.current?.focus();
  };
  const color = statusColor(friend.status);
  const box = vv
    ? { position: 'absolute' as const, left: 0, right: 0, top: vv.top, height: vv.height }
    : StyleSheet.absoluteFill;

  const page = (
    <View style={[ps.chatRoot, box]} {...dirProps()}>
      <NightSeaBackground dim={DIM.game} />
      <AppBar
        onBack={close}
        titleNode={
          <View style={ps.chatTitle}>
            <Txt
              font="press"
              size={M.press.label}
              lh={1.4}
              color={A.yellow}
              shadow={mTitleShadow()}
              numberOfLines={1}
              accessibilityRole="header"
            >
              {up(friend.name)}
            </Txt>
            <View style={ps.statusRow}>
              <View style={[ps.dotSmall, { backgroundColor: color }]} />
              <Txt size={M.vt.small} lh={1} color={friend.status === 'offline' ? A.muted : color}>
                {statusLabel(friend.status)}
              </Txt>
            </View>
          </View>
        }
        right={
          <MIconButton label={t('arcade.friends.mobile.actions')} onPress={() => setMenu(true)}>
            <PixelIcon rows={MORE_ICON} color={A.text} width={6} height={22} />
          </MIconButton>
        }
      />
      <ScrollView
        ref={scroll}
        style={ps.flex}
        contentContainerStyle={ps.messages}
        keyboardShouldPersistTaps="handled"
        accessibilityLabel={t('arcade.friends.chatWith', { name: friend.name })}
      >
        {model.messages.length === 0 ? (
          <View style={ps.emptyChat}>
            <Txt size={M.vt.body} align="center" color={A.textSoft}>
              {t('arcade.friends.noMessages')}
            </Txt>
          </View>
        ) : (
          model.messages.map((m) => <ChatBubble key={m.id} mine={m.mine} text={m.text} />)
        )}
      </ScrollView>
      <View style={[ps.composer, { paddingBottom: (vv ? 0 : insets.bottom) + 10 }]}>
        {model.sendError ? (
          <Txt size={M.vt.small} color={A.red} accessibilityLiveRegion="polite">
            {model.sendError}
          </Txt>
        ) : null}
        <View style={ps.inputRow}>
          <MInput
            ref={input}
            label={t('chat.placeholder')}
            placeholder={t('arcade.chat.placeholder')}
            value={model.draft}
            onChangeText={actions.onDraft}
            maxLength={500}
            returnKeyType="send"
            submitBehavior="submit"
            blurOnSubmit={false}
            onSubmitEditing={send}
            style={ps.flex}
          />
          <SendButton disabled={!canSend} onPress={send} />
        </View>
      </View>
    </View>
  );

  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      {Platform.OS === 'ios' ? (
        <KeyboardAvoidingView behavior="padding" style={ps.flex}>
          {page}
        </KeyboardAvoidingView>
      ) : (
        page
      )}
      {menu ? (
        <Sheet title={up(friend.name)} onClose={() => setMenu(false)}>
          <MButton
            label={t('arcade.friends.remove')}
            variant="danger"
            onPress={() => {
              setMenu(false);
              actions.onRemove(friend.id);
            }}
          />
          <MButton
            label={t('arcade.friends.block')}
            variant="danger"
            onPress={() => {
              setMenu(false);
              actions.onBlock(friend.id);
            }}
          />
        </Sheet>
      ) : null}
    </Modal>
  );
}

/**
 * Sohbet balonu: benimkiler satır sonunda sarı, karşı tarafınki başta panel renginde. Sağdan sola
 * dillerde dir=rtl ile kendiliğinden yer değiştirir. Oda sohbeti de kullanır.
 */
export function ChatBubble({ mine, text, from }: { mine: boolean; text: string; from?: string }) {
  return (
    <View style={[ps.bubble, mine ? ps.bubbleMine : ps.bubbleTheirs]}>
      {from ? (
        <Txt font="press" size={M.press.tiny} lh={1.4} color={mine ? A.ink : A.cyan}>
          {from}
        </Txt>
      ) : null}
      {/* Kullanıcı yazısı: yön içerikten (dir=auto); Arapça arayüzde Latin mesajın noktası kaymaz. */}
      <Text
        {...(Platform.OS === 'web' ? { dir: 'auto' } : null)}
        selectable
        style={[ps.userText, { color: mine ? A.ink : A.text }]}
      >
        {text}
      </Text>
    </View>
  );
}

/** Gönder: piksel üçgen (sağdan sola dillerde aynalı); pasifken soluk. */
export function SendButton({ disabled, onPress }: { disabled: boolean; onPress: () => void }) {
  return (
    <MButton
      accessibilityLabel={t('chat.send')}
      disabled={disabled}
      onPress={onPress}
      style={ps.squareBtn}
    >
      <PixelIcon
        rows={SEND_ICON}
        color={disabled ? A.faded : A.ink}
        width={14}
        height={14}
        flip={isRtl()}
      />
    </MButton>
  );
}

const ps = themed(() =>
  StyleSheet.create({
    flex: { flex: 1, minWidth: 0 },
    inputRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
    squareBtn: { width: 56, minHeight: M.hit + 4, marginBottom: 0, paddingHorizontal: 0 },
    btnRow: { flexDirection: 'row', gap: 10 },
    sectionHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    card: {
      gap: 10,
      padding: 12,
      borderWidth: M.border,
      borderColor: A.lineDim,
      backgroundColor: A.input,
    },
    friend: {
      minHeight: 64,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingVertical: 10,
      paddingHorizontal: 12,
      borderWidth: M.border,
      borderColor: A.line,
      backgroundColor: A.input,
    },
    pressed: { transform: [{ translateY: 2 }], borderColor: A.yellow },
    friendText: { flex: 1, minWidth: 0, gap: 4 },
    dot: { width: 12, height: 12, borderWidth: 2, borderColor: A.bgDeep },
    dotSmall: { width: 8, height: 8 },
    badge: {
      backgroundColor: A.yellow,
      borderWidth: 2,
      borderColor: A.orangeSh,
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
    chatRoot: { backgroundColor: A.bg, overflow: 'hidden' },
    chatTitle: { gap: 2 },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    messages: { padding: M.pad, gap: 10, flexGrow: 1, justifyContent: 'flex-end' },
    emptyChat: {
      alignSelf: 'center',
      padding: M.pad,
      backgroundColor: A.panelSolid,
      borderWidth: M.border,
      borderColor: A.line,
      boxShadow: mShadow(3),
    },
    composer: {
      gap: 6,
      paddingHorizontal: 12,
      paddingTop: 10,
      backgroundColor: A.panelSolid,
      borderTopWidth: M.border,
      borderColor: A.line,
    },
    bubble: {
      maxWidth: '82%',
      gap: 4,
      paddingVertical: 8,
      paddingHorizontal: 12,
      borderWidth: M.border,
      boxShadow: mShadow(3),
    },
    userText: { fontFamily: FONT.vt, fontSize: M.vt.body, lineHeight: 22 },
    bubbleMine: { alignSelf: 'flex-end', backgroundColor: A.yellow, borderColor: A.yellowHi },
    bubbleTheirs: { alignSelf: 'flex-start', backgroundColor: A.panelSolid, borderColor: A.line },
  }),
);
