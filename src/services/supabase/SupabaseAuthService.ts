import type { Session, SupabaseClient, User } from '@supabase/supabase-js';

import {
  AuthError,
  checkNickname,
  isValidEmail,
  isValidPassword,
  normalizeEmail,
  normalizeNickname,
  randomAvatar,
  type AccountProfile,
  type AuthErrorCode,
  type AuthListener,
  type AuthService,
  type AvatarId,
  type OAuthProvider,
  type Player,
  type RegisterInput,
} from '@/services/auth';

import { rpcErrorCode, type ProfileRow } from './rows';

/** Supabase Auth hata kodlarını uygulamanın kodlarına çevirir. */
function authErrorCode(error: { code?: string; message?: string } | null): AuthErrorCode {
  const code = error?.code ?? '';
  const message = (error?.message ?? '').toLowerCase();
  if (code === 'invalid_credentials' || message.includes('invalid login credentials')) {
    return 'invalid_credentials';
  }
  if (code === 'user_already_exists' || code === 'email_exists' || message.includes('already')) {
    return 'email_taken';
  }
  if (code === 'weak_password' || message.includes('password')) return 'weak_password';
  if (code === 'email_address_invalid' || code === 'validation_failed') return 'invalid_email';
  if (code === 'email_not_confirmed') return 'email_not_confirmed';
  if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit') {
    return 'rate_limited';
  }
  const rpc = rpcErrorCode(error);
  if (rpc === 'name_taken' || rpc === 'invalid_nickname') return rpc;
  return 'unknown';
}

function fail(error: { code?: string; message?: string } | null): never {
  throw new AuthError(authErrorCode(error));
}

/**
 * Kayıt tetikleyicisi (handle_new_user) adı reddedince Supabase Auth ayrıntıyı iletmez; yalnızca
 * "Database error ..." döner. Bu durumda ad yeniden sorulur (bkz. failSignUp).
 */
function isDatabaseError(error: { code?: string; message?: string; status?: number } | null) {
  return (
    error?.code === 'unexpected_failure' ||
    /database error/i.test(error?.message ?? '') ||
    (error?.status ?? 0) >= 500
  );
}

/**
 * Supabase Auth ile kimlik. Kayıtlı kullanıcı e-posta + şifreyle girer; misafir Supabase'in
 * anonim girişini kullanır ve sonradan e-posta/şifre bağlayarak kimliğini (id) koruyarak hesaba
 * yükselir. Profil (ad, avatar, istatistik) profiles tablosundadır; kayıt tetikleyicisi açar.
 */
export class SupabaseAuthService implements AuthService {
  readonly loginWithEmailOnly = true;
  private readonly listeners = new Set<AuthListener>();
  private current: Player | null = null;

  constructor(private readonly client: SupabaseClient) {
    client.auth.onAuthStateChange((_event, session) => {
      // Supabase, bu geri çağrının içinde başka Supabase çağrısı beklenmesini önermez.
      setTimeout(() => void this.refresh(session), 0);
    });
  }

  async getCurrentUser(): Promise<Player | null> {
    const { data } = await this.client.auth.getSession();
    return this.refresh(data.session);
  }

  async login(identifier: string, password: string): Promise<Player> {
    const email = normalizeEmail(identifier);
    if (!isValidEmail(email)) throw new AuthError('invalid_email');
    const { data, error } = await this.client.auth.signInWithPassword({ email, password });
    if (error) fail(error);
    return this.requirePlayer(data.session);
  }

  async register(input: RegisterInput): Promise<Player> {
    const { email, displayName } = this.validate(input);
    await this.requireNameAvailable(displayName);
    const { data, error } = await this.client.auth.signUp({
      email,
      password: input.password,
      options: { data: { username: displayName, avatar: randomAvatar() } },
    });
    if (error) await this.failSignUp(error, displayName);
    // E-posta onayı açıksa oturum onay bağlantısına tıklanınca açılır.
    if (!data.session) throw new AuthError('confirm_email');
    return this.requirePlayer(data.session);
  }

  /**
   * Hızlı oyun: anonim oturum. Ad önce sorulur; ön denetimle giriş arasında başkası alırsa
   * tetikleyici kaydı reddeder ve yine 'name_taken' döner (profil başka adla açılmaz).
   */
  async continueAsGuest(nickname: string, avatar?: AvatarId): Promise<Player> {
    if (checkNickname(nickname)) throw new AuthError('invalid_nickname');
    const username = normalizeNickname(nickname);
    await this.requireNameAvailable(username);
    const { data, error } = await this.client.auth.signInAnonymously({
      options: { data: { username, avatar: avatar ?? randomAvatar() } },
    });
    if (error) await this.failSignUp(error, username);
    return this.requirePlayer(data.session);
  }

  async isNameAvailable(name: string): Promise<boolean> {
    if (checkNickname(name)) return false;
    const { data, error } = await this.client.rpc('is_username_available', {
      p_username: normalizeNickname(name),
    });
    if (error) throw new AuthError(authErrorCode(error));
    return data === true;
  }

  /** Kayıt hatası: tetikleyici adı reddettiyse (yarış) 'name_taken', değilse olağan çeviri. */
  private async failSignUp(
    error: { code?: string; message?: string; status?: number },
    username: string,
  ): Promise<never> {
    if (isDatabaseError(error)) {
      const free = await this.isNameAvailable(username).catch(() => true);
      if (!free) throw new AuthError('name_taken');
    }
    fail(error);
  }

  /**
   * Sosyal giriş (yalnızca web). Sayfa Supabase üzerinden sağlayıcıya yönlenir; dönüşte istemci
   * (detectSessionInUrl, implicit akış) adresteki oturumu alır, /auth/callback ekranı da
   * returnPath'e geçer. Profil, handle_new_user tetikleyicisinde sağlayıcı bilgilerinden açılır.
   * Native uygulamada kullanılmaz: yönlendirme için expo-web-browser oturumu gerekir (kurulu değil).
   */
  async signInWithProvider(provider: OAuthProvider, returnPath: string): Promise<void> {
    const origin = typeof window !== 'undefined' ? window.location?.origin : undefined;
    if (typeof origin !== 'string' || !origin.startsWith('http')) {
      throw new AuthError('oauth_failed');
    }
    // Sağlayıcı panelde açılmamışsa Supabase ham bir JSON hata sayfası gösterir: önce sor.
    if (!(await this.providerEnabled(provider))) throw new AuthError('provider_disabled');
    const redirectTo = `${origin}/auth/callback?next=${encodeURIComponent(returnPath)}`;
    const { error } = await this.client.auth.signInWithOAuth({ provider, options: { redirectTo } });
    if (error)
      throw new AuthError(
        error.code === 'over_request_rate_limit' ? 'rate_limited' : 'oauth_failed',
      );
  }

  private providers: Promise<Record<string, boolean> | null> | null = null;

  /** Auth ayarlarındaki açık sağlayıcılar (bir kez sorulur). Sorulamazsa açık varsayılır. */
  private async providerEnabled(provider: OAuthProvider): Promise<boolean> {
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
    const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    if (!url || !key) return true;
    this.providers ??= fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } })
      .then(async (res) =>
        res.ok
          ? (((await res.json()) as { external?: Record<string, boolean> }).external ?? null)
          : null,
      )
      .catch(() => null);
    const external = await this.providers;
    if (!external) {
      this.providers = null;
      return true;
    }
    return external[provider] !== false;
  }

  async upgradeGuestToAccount(input: RegisterInput): Promise<Player> {
    const { data: sessionData } = await this.client.auth.getSession();
    const user = sessionData.session?.user;
    if (!user) throw new AuthError('not_signed_in');
    if (!user.is_anonymous) throw new AuthError('not_guest');
    const { email, displayName } = this.validate(input);
    await this.requireNameAvailable(displayName);

    // 1) E-posta bağla. Onay açıksa e-posta, bağlantıya tıklanana kadar "beklemede" kalır.
    const linked = await this.client.auth.updateUser({ email });
    if (linked.error) fail(linked.error);
    if (normalizeEmail(linked.data.user?.email ?? '') !== email) {
      throw new AuthError('confirm_email');
    }
    // 2) Şifre koy, 3) profili hesaba çevir (ad benzersizliği sunucuda yeniden denetlenir).
    const secured = await this.client.auth.updateUser({ password: input.password });
    if (secured.error) fail(secured.error);
    await this.client.auth.refreshSession();
    const upgraded = await this.client.rpc('upgrade_profile', { p_username: displayName });
    if (upgraded.error) fail(upgraded.error);
    const { data } = await this.client.auth.getSession();
    return this.requirePlayer(data.session);
  }

  async getProfile(playerId: string): Promise<AccountProfile | null> {
    const { data } = await this.client
      .from('profiles')
      .select('*')
      .eq('id', playerId)
      .maybeSingle<ProfileRow>();
    if (!data) return null;
    const { data: session } = await this.client.auth.getSession();
    const email = session.session?.user.id === playerId ? (session.session.user.email ?? '') : '';
    return {
      email,
      createdAt: data.created_at,
      stats: {
        played: data.wins + data.losses,
        won: data.wins,
        shots: data.shots,
        hits: data.hits,
      },
    };
  }

  async logout(): Promise<void> {
    // Misafir çıkınca anonim kimliğine bir daha giremez: adı bırakılır, yeniden alınabilsin.
    if (this.current?.isGuest) {
      try {
        await this.client.rpc('release_guest_name');
      } catch {
        // Ağ hatası: çıkış yine yapılır; ad 24 saat sonra bayat sayılır.
      }
    }
    await this.client.auth.signOut();
    this.set(null);
  }

  onAuthChange(listener: AuthListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private validate(input: RegisterInput) {
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) throw new AuthError('invalid_email');
    if (!isValidPassword(input.password)) throw new AuthError('weak_password');
    if (checkNickname(input.displayName)) throw new AuthError('invalid_nickname');
    return { email, displayName: normalizeNickname(input.displayName) };
  }

  private async requireNameAvailable(name: string): Promise<void> {
    const { data, error } = await this.client.rpc('is_username_available', { p_username: name });
    if (error) fail(error);
    if (data !== true) throw new AuthError('name_taken');
  }

  private async requirePlayer(session: Session | null): Promise<Player> {
    const player = await this.refresh(session);
    if (!player) throw new AuthError('unknown');
    return player;
  }

  /** Oturumdan oyuncuyu kurar (profil satırıyla) ve dinleyicilere bildirir. */
  private async refresh(session: Session | null): Promise<Player | null> {
    if (!session) {
      this.set(null);
      return null;
    }
    const player = await this.loadPlayer(session.user);
    this.set(player);
    return player;
  }

  private async loadPlayer(user: User): Promise<Player | null> {
    const { data } = await this.client
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle<ProfileRow>();
    if (!data) return null;
    return {
      id: user.id,
      displayName: data.username,
      avatar: data.avatar_url as AvatarId,
      isGuest: user.is_anonymous ?? data.is_guest,
    };
  }

  private set(player: Player | null): void {
    const same =
      player?.id === this.current?.id &&
      player?.displayName === this.current?.displayName &&
      player?.isGuest === this.current?.isGuest &&
      player?.avatar === this.current?.avatar;
    this.current = player;
    if (same) return;
    for (const l of [...this.listeners]) l(player);
  }
}
