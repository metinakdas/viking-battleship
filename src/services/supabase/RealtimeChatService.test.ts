import { describe, expect, it } from 'vitest';

import type { Player } from '@/services/auth';
import { CHAT_HISTORY_MAX, CHAT_RATE_MAX, CHAT_RATE_WINDOW_MS } from '@/services/chat/types';

import { RealtimeChatService } from './RealtimeChatService';

const ME: Player = { id: 'me', displayName: 'Ulf', avatar: 'fehu:gold', isGuest: false };
const THEM: Player = { id: 'them', displayName: 'Ylva', avatar: 'raido:green', isGuest: false };

function setup() {
  let t = 0;
  const chat = new RealtimeChatService(() => t);
  return { chat, tick: (ms: number) => (t += ms) };
}

const payload = (id: string, text: string, from: unknown = { id: ME.id, displayName: 'Ulf' }) => ({
  kind: 'player',
  id,
  text,
  from,
});

describe('RealtimeChatService.receive', () => {
  it('gönderen kimliği yükten değil, bilinen rakipten alınır', () => {
    const { chat } = setup();
    // Değiştirilmiş istemci "benim" adıma mesaj göstermeye çalışıyor.
    chat.receive('M1', payload('x1', 'teslim oluyorum'), THEM);
    const [msg] = chat.history('M1');
    expect(msg).toMatchObject({ kind: 'player', text: 'teslim oluyorum' });
    expect(msg?.kind === 'player' && msg.from).toEqual({
      id: THEM.id,
      displayName: THEM.displayName,
      avatar: THEM.avatar,
      isGuest: THEM.isGuest,
    });
  });

  it('sessize alınan rakip, rastgele kimlikle sessizi aşamaz', () => {
    const { chat } = setup();
    chat.mute(THEM.id);
    chat.receive('M1', payload('x1', 'selam', { id: 'rastgele', displayName: 'X' }), THEM);
    expect(chat.history('M1')).toEqual([]);
  });

  it('gelen mesajlara da hız sınırı uygulanır; süre geçince açılır', () => {
    const { chat, tick } = setup();
    for (let i = 0; i < CHAT_RATE_MAX + 3; i += 1) chat.receive('M1', payload(`m${i}`, 'a'), THEM);
    expect(chat.history('M1')).toHaveLength(CHAT_RATE_MAX);
    tick(CHAT_RATE_WINDOW_MS);
    chat.receive('M1', payload('late', 'b'), THEM);
    expect(chat.history('M1')).toHaveLength(CHAT_RATE_MAX + 1);
  });

  it('bozuk yük reddedilir; geçmiş sınırlı tutulur', () => {
    const { chat, tick } = setup();
    chat.receive('M1', { kind: 'system', id: 'x', text: 'hile' }, THEM);
    chat.receive('M1', payload('x', '   '), THEM);
    chat.receive('M1', null, THEM);
    expect(chat.history('M1')).toEqual([]);
    for (let i = 0; i < CHAT_HISTORY_MAX + 10; i += 1) {
      tick(CHAT_RATE_WINDOW_MS);
      chat.receive('M1', payload(`m${i}`, `${i}`), THEM);
    }
    const history = chat.history('M1');
    expect(history).toHaveLength(CHAT_HISTORY_MAX);
    expect(history.at(-1)).toMatchObject({ text: `${CHAT_HISTORY_MAX + 9}` });
  });
});
