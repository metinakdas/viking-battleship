import type { Player } from '@/services/auth';
import { MockChatService } from '@/services/chat/MockChatService';
import { CHAT_MAX_LENGTH, type ChatMessage } from '@/services/chat/types';

/** Kanala bağlı gönderici: maç kanalında Realtime Broadcast. */
export type ChatSender = (message: ChatMessage) => void;

/**
 * Maç içi sohbet. Mesajlar Supabase Realtime Broadcast ile karşı tarafa gider ve veritabanına
 * HİÇ yazılmaz (500 MB kotası). Geçmiş yalnızca bu oturumun belleğindedir.
 *
 * Bir kanal gerçek maça bağlanana kadar (ör. hâlâ sahte olan oda kodu akışı) sahte sohbet gibi
 * davranır; doğrulama, hız sınırı ve sessize alma üst sınıftan gelir.
 */
export class RealtimeChatService extends MockChatService {
  private readonly senders = new Map<string, ChatSender>();

  /** Maç taşıyıcısı kanalı açınca çağırır; dönen fonksiyon bağı çözer. */
  bind(channel: string, send: ChatSender): () => void {
    this.senders.set(channel, send);
    return () => {
      if (this.senders.get(channel) === send) this.senders.delete(channel);
    };
  }

  override sendMessage(channel: string, from: Player, raw: string): ChatMessage {
    const message = super.sendMessage(channel, from, raw);
    this.senders.get(channel)?.(message);
    return message;
  }

  /** Karşı taraftan gelen yayın. Ağdan gelene güvenme: biçim ve uzunluk yeniden denetlenir. */
  receive(channel: string, payload: unknown): void {
    const message = parseRemote(channel, payload);
    if (message) this.push(channel, message);
  }
}

function parseRemote(channel: string, payload: unknown): ChatMessage | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  const from = p.from as Record<string, unknown> | undefined;
  if (
    p.kind !== 'player' ||
    typeof p.id !== 'string' ||
    typeof p.text !== 'string' ||
    !from ||
    typeof from.id !== 'string' ||
    typeof from.displayName !== 'string'
  ) {
    return null;
  }
  const text = p.text.trim();
  if (!text || [...text].length > CHAT_MAX_LENGTH) return null;
  return {
    id: p.id.slice(0, 80),
    kind: 'player',
    channel,
    from: {
      id: from.id,
      displayName: from.displayName.slice(0, 16),
      avatar: (typeof from.avatar === 'string'
        ? from.avatar
        : 'algiz:red') as `${string}:${string}`,
      isGuest: from.isGuest === true,
    },
    text,
    at: Date.now(),
  };
}
