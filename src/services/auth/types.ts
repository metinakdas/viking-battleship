/** Avatar: "figür:renk", ör. "captain:red" (eski kayıtlarda "algiz:red"). Çizim: arcade/PixelAvatar. */
export type AvatarId = `${string}:${string}`;

/** Her yerde kullanılan oyuncu kimliği. Misafir ve girişli aynı şekle sahiptir. */
export type Player = {
  readonly id: string;
  readonly displayName: string;
  readonly avatar: AvatarId;
  readonly isGuest: boolean;
};

export type PlayerStats = {
  readonly played: number;
  readonly won: number;
  readonly shots: number;
  readonly hits: number;
};

/** Girişli kullanıcının ek bilgileri (şimdilik mock). */
export type AccountProfile = {
  readonly email: string;
  readonly createdAt: string;
  readonly stats: PlayerStats;
};

export type AuthErrorCode =
  | 'invalid_email'
  | 'weak_password'
  | 'invalid_nickname'
  | 'email_taken'
  | 'name_taken'
  | 'invalid_credentials'
  | 'not_guest'
  | 'not_signed_in'
  /** Supabase: e-posta onaylanmadan giriş denendi. */
  | 'email_not_confirmed'
  /** Supabase: onay bağlantısı gönderildi; oturum onaydan sonra açılır. */
  | 'confirm_email'
  | 'rate_limited'
  /** Sosyal giriş (Google, X, GitHub) sağlayıcıdan hatayla döndü ya da başlatılamadı. */
  | 'oauth_failed'
  /** Sosyal giriş sağlayıcısı sunucuda henüz açılmamış. */
  | 'provider_disabled'
  | 'unknown';

export class AuthError extends Error {
  readonly code: AuthErrorCode;
  constructor(code: AuthErrorCode) {
    super(code);
    this.name = 'AuthError';
    this.code = code;
  }
}

export type RegisterInput = { email: string; password: string; displayName: string };

/** Sosyal giriş sağlayıcıları (Supabase Auth adlarıyla; X = OAuth 2.0). */
export type OAuthProvider = 'google' | 'x' | 'github';

export type AuthListener = (player: Player | null) => void;

/**
 * Kimlik servisi. Şimdilik MockAuthService (cihazda saklar); gerçek sağlayıcı (ör. Supabase)
 * aynı arayüzle sonra takılacak.
 */
export interface AuthService {
  /** Giriş yalnızca e-postayla mı (Supabase); değilse kullanıcı adı da olur (sahte servis). */
  readonly loginWithEmailOnly?: boolean;
  /** Uygulama açılışında kayıtlı oturumu yükler. */
  getCurrentUser(): Promise<Player | null>;
  /** Kullanıcı adı ya da e-posta + şifre. */
  login(identifier: string, password: string): Promise<Player>;
  register(input: RegisterInput): Promise<Player>;
  /**
   * Hızlı oyun: misafir oturumu. Ad oyunda başka biri (hesap ya da etkin misafir) tarafından
   * kullanılıyorsa 'name_taken' fırlatır; ad hiçbir zaman sessizce değiştirilmez.
   */
  continueAsGuest(nickname: string, avatar?: AvatarId): Promise<Player>;
  /**
   * Ad şu an alınabilir mi (büyük/küçük harf duyarsız; çağıranın kendi adı sayılmaz)? Yazarken
   * ön denetim içindir; asıl karar girişte sunucudadır. Ağ hatasında fırlatır.
   */
  isNameAvailable(name: string): Promise<boolean>;
  /**
   * Sosyal giriş: sayfa sağlayıcıya yönlenir, dönüşte /auth/callback oturumu tamamlar ve
   * returnPath'e gider. Yalnızca gerçek sunucuda ve web'de; yoksa arayüz düğmeleri kapatır.
   */
  signInWithProvider?(provider: OAuthProvider, returnPath: string): Promise<void>;
  /** Misafiri hesaba yükseltir; oyuncu kimliği (id) korunur. */
  upgradeGuestToAccount(input: RegisterInput): Promise<Player>;
  getProfile(playerId: string): Promise<AccountProfile | null>;
  logout(): Promise<void>;
  onAuthChange(listener: AuthListener): () => void;
}
