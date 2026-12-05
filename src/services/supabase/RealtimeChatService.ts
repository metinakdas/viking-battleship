import type { Player } from '@/services/auth';
import { MockChatService } from '@/services/chat/MockChatService';
import {
  CHAT_MAX_LENGTH,
  CHAT_RATE_MAX,
  CHAT_RATE_WINDOW_MS,
  type ChatMessage,
} from '@/services/chat/types';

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
  private readonly receivedAt = new Map<string, number[]>();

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

  /**
   * Karşı taraftan gelen yayın. Ağdan gelene güvenme: biçim ve uzunluk yeniden denetlenir.
   * Gönderen kimliği yükten değil, kanalın bilinen rakibinden alınır (yük istemcide üretilir;
   * değiştirilmiş bir istemci "senin" adına mesaj gösteremesin, sessize almayı aşamasın).
   * Gönderenin hız sınırı gelen tarafta da uygulanır: fazlası sessizce atılır.
   */
  receive(channel: string, payload: unknown, from: Player): void {
    const message = parseRemote(channel, payload, from);
    if (!message) return;
    const now = this.now();
    const recent = (this.receivedAt.get(channel) ?? []).filter(
      (t) => now - t < CHAT_RATE_WINDOW_MS,
    );
    if (recent.length >= CHAT_RATE_MAX) return;
    this.receivedAt.set(channel, [...recent, now]);
    this.push(channel, { ...message, at: now });
  }
}

function parseRemote(channel: string, payload: unknown, from: Player): ChatMessage | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const p = payload as Record<string, unknown>;
  if (p.kind !== 'player' || typeof p.id !== 'string' || typeof p.text !== 'string') {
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
      displayName: from.displayName,
      avatar: from.avatar,
      isGuest: from.isGuest,
    },
    text,
    at: Date.now(),
  };
}
