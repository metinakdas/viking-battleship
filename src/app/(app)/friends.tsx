import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import {
  FriendsScreen,
  type DirectMessage,
  type FriendItem,
  type FriendStatus,
} from '@/features/arcade/screens/FriendsScreen';
import { t, upperLocale } from '@/i18n';
import { presence, social } from '@/services';
import { SocialError, type FriendEntry, type PresenceStatus } from '@/services/supabase';
import { useAuthStore } from '@/store/authStore';

const up = (s: string) => s.toLocaleUpperCase(upperLocale());
const EMPTY_PRESENCE: ReadonlyMap<string, PresenceStatus> = new Map();
const subscribePresence = (cb: () => void) => presence?.subscribe(cb) ?? (() => {});
const getPresence = () => presence?.getStates() ?? EMPTY_PRESENCE;

function friendError(e: unknown): string {
  const code = e instanceof SocialError ? e.code : 'unknown';
  switch (code) {
    case 'user_not_found':
    case 'cannot_add_self':
    case 'user_blocked':
    case 'account_required':
      return up(t(`arcade.friends.errors.${code}`));
    case 'too_long':
      return up(t('chat.errors.too_long'));
    case 'rate_limited':
      return up(t('chat.errors.rate_limited'));
    default:
      return up(t('arcade.friends.errors.unknown'));
  }
}

/** Dostlar ve özel mesajlar (yalnızca gerçek sunucuda, hesabı olan kaptanlar için). */
export default function Friends() {
  const player = useAuthStore((s) => s.player);
  const me = player?.id ?? '';
  const ready = Boolean(social && player && !player.isGuest);

  const [entries, setEntries] = useState<readonly FriendEntry[]>([]);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [messages, setMessages] = useState<readonly DirectMessage[]>([]);
  const [addName, setAddName] = useState('');
  const [addError, setAddError] = useState<string | undefined>();
  const [addInfo, setAddInfo] = useState<string | undefined>();
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const states = useSyncExternalStore(subscribePresence, getPresence, getPresence);

  const fetchLists = useCallback(
    () =>
      social && me
        ? Promise.all([social.friends(me), social.unreadCounts(me)])
        : Promise.resolve(null),
    [me],
  );
  const reload = useCallback(async () => {
    const lists = await fetchLists();
    if (!lists) return;
    setEntries(lists[0]);
    setUnread(lists[1]);
  }, [fetchLists]);

  // İlk yükleme ve anlık güncellemeler (istek geldi/kabul edildi, yeni mesaj).
  useEffect(() => {
    if (!ready || !social) return;
    let alive = true;
    const refresh = () =>
      void fetchLists().then((lists) => {
        if (!alive || !lists) return;
        setEntries(lists[0]);
        setUnread(lists[1]);
      });
    refresh();
    const offFriends = social.onFriendshipChange(refresh);
    const offMessages = social.onMessage((row) => {
      if (row.sender_id === selectedId) {
        setMessages((list) => [...list, { id: row.id, mine: false, text: row.content }]);
        void social?.markRead(me, row.sender_id);
      } else {
        setUnread((u) => ({ ...u, [row.sender_id]: (u[row.sender_id] ?? 0) + 1 }));
      }
    });
    return () => {
      alive = false;
      offFriends();
      offMessages();
    };
  }, [ready, fetchLists, selectedId, me]);

  // Seçili dostun konuşması; açılınca okundu işaretlenir.
  useEffect(() => {
    if (!ready || !social || !selectedId) return;
    let alive = true;
    void social.conversation(me, selectedId).then((rows) => {
      if (!alive) return;
      setMessages(rows.map((r) => ({ id: r.id, mine: r.sender_id === me, text: r.content })));
      setUnread((u) => ({ ...u, [selectedId]: 0 }));
      void social?.markRead(me, selectedId);
    });
    return () => {
      alive = false;
    };
  }, [ready, selectedId, me]);

  const items = useMemo(() => {
    const status = (id: string): FriendStatus => states.get(id) ?? 'offline';
    const of = (kind: FriendEntry['kind']): FriendItem[] =>
      entries
        .filter((e) => e.kind === kind)
        .map((e) => ({
          id: e.user.id,
          friendshipId: e.friendshipId,
          name: e.user.username,
          status: kind === 'friend' ? status(e.user.id) : 'offline',
          unread: unread[e.user.id] ?? 0,
        }));
    return {
      friends: of('friend'),
      incoming: of('incoming'),
      outgoing: of('outgoing'),
      blocked: of('blocked'),
    };
  }, [entries, states, unread]);

  const run = async (action: () => Promise<void>, onError: (msg: string) => void) => {
    setBusy(true);
    try {
      await action();
      await reload();
    } catch (e) {
      onError(friendError(e));
    } finally {
      setBusy(false);
    }
  };

  const selected = items.friends.find((f) => f.id === selectedId) ?? null;

  return (
    <FriendsScreen
      model={{
        state: !social ? 'offline' : player?.isGuest ? 'guest' : 'ready',
        ...items,
        selected,
        messages: selected ? messages : [],
        addName,
        addError,
        addInfo,
        draft,
        sendError,
        busy,
      }}
      actions={{
        onBack: () => (router.canGoBack() ? router.back() : router.replace('/lobby')),
        onProfile: () => router.push('/profile'),
        onAddName: (v) => {
          setAddName(v);
          setAddError(undefined);
          setAddInfo(undefined);
        },
        onAdd: () =>
          void run(async () => {
            await social!.sendRequest(addName);
            setAddName('');
            setAddInfo(up(t('arcade.friends.sent')));
          }, setAddError),
        onSelect: (id) => {
          setMessages([]);
          setSelectedId(id);
        },
        onDeselect: () => setSelectedId(null),
        onAccept: (fid) => void run(() => social!.respond(fid, true), setAddError),
        onDecline: (fid) => void run(() => social!.respond(fid, false), setAddError),
        onRemove: (id) =>
          void run(async () => {
            await social!.remove(id);
            if (id === selectedId) setSelectedId(null);
          }, setAddError),
        onBlock: (id) =>
          void run(async () => {
            await social!.block(id);
            if (id === selectedId) setSelectedId(null);
          }, setAddError),
        onDraft: (v) => {
          setDraft(v);
          setSendError(undefined);
        },
        onSend: () => {
          if (!selectedId || !draft.trim()) return;
          void run(async () => {
            const row = await social!.send(selectedId, draft);
            setDraft('');
            setMessages((list) => [...list, { id: row.id, mine: true, text: row.content }]);
          }, setSendError);
        },
      }}
    />
  );
}
