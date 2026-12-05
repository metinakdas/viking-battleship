# Çevrimiçi mimari: Supabase + Cloudflare Pages

Tamamı ücretsiz katmanlarda, kendi sunucusu olmadan çalışan çevrimiçi altyapı.

| Parça | Servis | Görev |
|---|---|---|
| Site | Cloudflare Pages (`*.pages.dev`) | `expo export --platform web` çıktısını yayınlar |
| Veritabanı | Supabase PostgreSQL | Profiller, arkadaşlık, özel mesajlar, maçlar, hamleler |
| Kimlik | Supabase Auth | E-posta + şifre, misafir (anonim giriş) |
| Anlık iletişim | Supabase Realtime | Postgres Changes, Broadcast, Presence |
| Oyun kuralları | PostgreSQL fonksiyonları (`SECURITY DEFINER`) | Yerleştirme, atış, süre, teslim, rövanş |
| Uyutmama | GitHub Actions | 3 günde bir Supabase'e hafif istek |

`EXPO_PUBLIC_SUPABASE_URL` ve `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` tanımlı değilse uygulama
eskisi gibi sahte (cihazda) servislerle çalışır. Geliştirme ve testler sunucusuz da yürür.

## Klasör yapısı

```
supabase/
  migrations/20261203000000_init.sql  Tablolar, RLS, fonksiyonlar, Realtime yetkileri, pg_cron
  migrations/20261205000000_friendship_broadcast.sql  Arkadaşlık değişikliğini Broadcast ile bildirir
  migrations/20261206000001_security_hardening.sql    Hız sınırları, temizlik, private şema, ad kuralları
  tests/schema.test.ts                SQL'in testleri (PGlite = WASM PostgreSQL, sunucu gerekmez)
  tests/supabaseStubs.sql             Testler için auth/realtime şemalarının taklidi
.github/workflows/keep-alive.yml      Supabase'i uyutmayan zamanlanmış iş
.env.example                          İstemci ortam değişkenleri
src/services/supabase/
  client.ts                  Supabase istemcisi (yapılandırma yoksa null)
  rows.ts                    Satır tipleri, RPC hata kodları
  SupabaseAuthService.ts     Kayıt, giriş, misafir, misafiri hesaba yükseltme
  SupabaseMatchmakingService.ts  find_match + 'user:<id>' kanalında eşleşme bildirimi
  SupabaseGameTransport.ts   Çevrimiçi maç: RPC ile hamle, Realtime ile güncelleme
  matchView.ts               Satırlardan arayüz görünümü (saf fonksiyon, testli)
  RealtimeChatService.ts     Maç içi sohbet (Broadcast, veritabanına yazılmaz)
  realtime.ts                'online' Presence ve kullanıcıya özel bildirim kanalı
  SocialService.ts           Arkadaşlık ve kalıcı özel mesajlar
  index.ts                   Hepsini birbirine bağlar
src/app/(app)/friends.tsx    Dostlar ve özel mesaj ekranı
```

UI yalnızca `src/services/index.ts`'teki arayüzleri görür; sahte ve gerçek servisler aynı
arayüzü uygular.

## Realtime kanalları

| Kanal | Tür | İçerik |
|---|---|---|
| `online` | Presence | Herkesin "çevrimiçi / oyunda" durumu |
| `user:<id>` | Postgres Changes | Bekleyen oyuncu için açılan maç, gelen mesaj |
| `user:<id>` | Broadcast (veritabanından) | Arkadaşlık değişikliği: boş "listeyi tazele" bildirimi |
| `match:<id>` | Postgres Changes | `matches` güncellemesi, yeni `moves` satırı |
| `match:<id>` | Broadcast | Maç içi sohbet (veritabanına yazılmaz) |
| `match:<id>` | Presence | Rakibin bağlantısı |

Kanalların hepsi özel (private). Kimin hangi kanala girebileceğine `can_use_realtime_topic`
fonksiyonu karar verir. Postgres Changes satırları ayrıca tablo RLS'inden geçer.

Arkadaşlık için Postgres Changes kullanılmaz: RLS'li tablolarda DELETE olayının eski satırında
yalnızca birincil anahtar bulunur, `requester_id`/`addressee_id` süzgeçli DELETE aboneliği hiç
tetiklenmez (arkadaşlıktan çıkarma, reddetme ve engelleme karşı tarafa ulaşmazdı). Bunun yerine
`friendships` tablosundaki tetikleyici iki tarafın `user:<id>` kanalına `realtime.send` ile yayın yapar.

## Güvenlik ve hile koruması

- Tüm tablolarda RLS açık. Varsayılan yetkiler geri alınır, yalnızca gerekenler verilir.
- `boards`: her oyuncu yalnızca kendi satırını okur. Rakibin gemileri istemciye hiç gelmez,
  oyun bittikten sonra da gelmez. Oyun sonunda rakip tahtasında yalnızca batırılan gemiler görünür.
- Gemi yerleşimi yalnızca `place_ships` ile yazılır: eksik/fazla gemi, tahta dışı, çakışma,
  temas (çapraz dahil) reddedilir. İstemciye doğrudan yazma yetkisi verilmez.
- Atış yalnızca `make_move` ile yapılır: sıra, faz, sınırlar ve aynı kareye ikinci atış
  sunucuda denetlenir; sonuç sunucuda hesaplanır.
- Tur süresi sunucuda tutulur (`turn_ends_at`). Süre dolunca `claim_timeout` rastgele atış ya
  da sıra geçişi uygular. Hükmen galibiyet `claim_disconnect_win` ile, sunucunun kendi nabız
  kaydına bakılarak verilir.
- İstatistikler (`wins`, `losses`, `shots`, `hits`) yalnızca sunucu fonksiyonlarınca yazılır.
- Misafirler arkadaşlık ve özel mesaj kullanamaz; misafir adları kendi aralarında benzersiz
  değildir ama bir hesabın adını birebir alamaz. Adlarda görünmez/yön değiştiren karakterler
  reddedilir, ad NFKC ile normalleştirilir.
- Hız sınırları (`private.rate_limits`): özel mesaj dakikada 20 / günde 500, arkadaşlık
  işlemleri saatte 60, maç açma saatte 30. Aşılınca `rate_limited` hatası döner.
- RLS yardımcısı `are_friends` API'ye açık olmayan `private` şemasındadır. Yeni fonksiyonlar
  kimseye kendiliğinden EXECUTE vermez; yetki her fonksiyona tek tek verilir.
- Süresi dolmuş turda atış reddedilir (`turn_expired`). Tek atış yapılmadan biten maç
  istatistiğe yazılmaz. Rövanş yalnızca maç bittikten sonraki 5 dakikada ve iki oyuncu da
  boştayken açılır.
- Maç içi sohbette gönderen kimliği yükten değil, kanalın bilinen rakibinden alınır.
- `online` Presence kanalı oturum açmış herkese açıktır ve anahtarı istemci seçer: çevrimiçi /
  oyunda durumu yalnızca bilgi amaçlıdır, gizli değildir ve değiştirilmiş bir istemciyle taklit
  edilebilir. Hiçbir yetki kararı bu duruma dayanmamalıdır.
- `public/_headers`: CSP, çerçeveleme yasağı ve diğer güvenlik başlıkları (Cloudflare Pages).
  Supabase projesi değişirse CSP'deki `connect-src` adresi de güncellenmeli.
- Kurallar istemci motoruyla (`src/game`) birebir aynıdır. Testler aynı rastgele oyunu hem
  motorda hem veritabanında oynatıp her atışı karşılaştırır.

## Kurulum

### 1. Supabase

1. [supabase.com](https://supabase.com)'da proje aç (bölge: Frankfurt, Türkiye'ye en yakın).
2. **SQL Editor** → `supabase/migrations/` içindeki dosyaları ad sırasıyla (eskiden yeniye) tek tek
   yapıştır → Run.
3. **Authentication → Sign In / Providers**:
   - Email: açık. Geliştirmede **Confirm email** kapalı (Supabase'in kendi e-posta sınırı çok düşük).
   - **Allow anonymous sign-ins**: açık (misafir oyuncular için).
4. **Realtime → Settings**: **Allow public access** kapalı (yalnızca özel kanallar).
5. **Database → Extensions**: `pg_cron` açık değilse aç ve SQL dosyasının son bölümünü
   (10. bölüm) tekrar çalıştır. Gece 03:30'da (UTC) eski maçlar temizlenir.
6. **Project Settings → API**: Project URL ve publishable anahtarını al.

E-posta onayı açılacaksa: **Authentication → Emails → SMTP Settings** bölümüne ücretsiz bir
SMTP sağlayıcısı (ör. Resend) bağlanır. Kodda değişiklik gerekmez; uygulama onay bekleyen
kullanıcıya bilgi mesajı gösterir.

### 2. Yerel geliştirme

```bash
cp .env.example .env    # değerleri doldur
npx expo start
```

Canlı veritabanına dokunmadan (cihaz içi sahte servislerle) web derlemesi almak için `.env`
yüklenmemeli **ve Metro önbelleği temizlenmeli**; `--clear` olmadan Metro eski paketi yeniden
kullanır ve derleme yine canlı Supabase'e bağlanır:

```bash
EXPO_NO_DOTENV=1 npx expo export --platform web --clear --output-dir <klasör>
grep -c <proje-ref> <klasör>/_expo/static/js/web/entry-*.js   # 0 olmalı
```

### 3. Cloudflare Pages

1. Cloudflare → Workers & Pages → Create → Pages → GitHub deposunu bağla.
2. Build command: `npx expo export --platform web` · Output directory: `dist`
3. Environment variables: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
4. Supabase → Authentication → URL Configuration → Site URL: `https://<proje>.pages.dev`

Site tek sayfalık uygulama olduğu için (404.html yok) Pages bilinmeyen adresleri `index.html`'e
yönlendirir; `/room/KOD` ve `/game/<id>` gibi linkler doğrudan açılır.

### 4. Sosyal giriş (Google, X, GitHub)

Giriş ekranı açılışta "hızlı oyun" gösterir: avatar + kaptan adı + dil → **OYNA** (anonim
oturum). Altındaki Google / Twitter (X) / GitHub düğmeleri `signInWithOAuth` ile sağlayıcıya
yönlendirir; dönüş adresi `/auth/callback?next=…`, oturumu istemci adresten alır
(`detectSessionInUrl`, implicit akış). Profil `handle_new_user` tetikleyicisinde sağlayıcının
takma adından/adından türetilir, avatar piksel denizci setinden rastgele atanır
(`20261206000002_oauth_profiles.sql`). Sağlayıcı panelde açık değilse düğme "henüz açık değil"
der (Auth ayarları `/auth/v1/settings` ile sorulur). Native uygulamada düğmeler gizlidir.

Her sağlayıcı için geri dönüş (callback) adresi aynıdır:
`https://angtlhyuzpkrmfmxwjbf.supabase.co/auth/v1/callback`

1. **Google**: [Google Cloud Console](https://console.cloud.google.com) → APIs & Services →
   OAuth consent screen (External, uygulama adı, destek e-postası; kapsamlar: `email`,
   `profile`, `openid`) → Credentials → Create credentials → OAuth client ID → Web application.
   Authorized JavaScript origins: `https://amiral-batti.pages.dev`; Authorized redirect URIs:
   yukarıdaki callback adresi. Client ID ve Client secret'ı kopyala.
2. **X (Twitter)**: [developer.x.com](https://developer.x.com) → Projects & Apps → uygulama →
   User authentication settings → Set up: OAuth 2.0 açık, App type "Web App", Callback URI:
   callback adresi, Website URL: `https://amiral-batti.pages.dev`; "Request email from users"
   açık. Keys and tokens → OAuth 2.0 Client ID ve Client Secret'ı kopyala.
3. **GitHub**: GitHub → Settings → Developer settings → OAuth Apps → New OAuth App. Homepage
   URL: `https://amiral-batti.pages.dev`; Authorization callback URL: callback adresi. Client ID
   ve yeni oluşturulan Client secret'ı kopyala.
4. **Supabase → Authentication → Sign In / Providers**: **Google**, **X / Twitter (OAuth 2.0)**
   (eski "Twitter (OAuth 1.0a)" değil) ve **GitHub**'ı aç; her birine Client ID ve Client
   Secret'ı yapıştır → Save.
5. **Supabase → Authentication → URL Configuration → Redirect URLs**:
   `https://amiral-batti.pages.dev/**` ekle (yerelde denemek için ayrıca
   `http://localhost:8081/**`). Site URL `https://amiral-batti.pages.dev` kalır.
6. Migration'ı uygula: SQL Editor → `supabase/migrations/20261206000002_oauth_profiles.sql`.

Aynı e-postayla önceden e-posta/şifre hesabı açılmışsa Supabase sağlayıcı kimliğini o hesaba
bağlar (yeni profil açılmaz). Sağlayıcının profil fotoğrafı kullanılmaz (CSP `img-src` yalnızca
kendi kaynağımız); herkes piksel avatarla görünür.

### 5. GitHub Actions (keep-alive)

Depo → Settings → Secrets and variables → Actions:
`SUPABASE_URL`, `SUPABASE_ANON_KEY` (publishable anahtar). Actions sekmesinden
"Supabase keep-alive" işi elle de çalıştırılabilir.

## Testler

```bash
npx vitest run supabase   # SQL şeması (PGlite)
npx vitest run            # hepsi
```

## Ücretsiz katman notları

- Supabase: 500 MB veritabanı, 50.000 aylık aktif kullanıcı, Realtime'da 200 eşzamanlı bağlantı
  ve ayda 2 milyon mesaj. 7 gün etkinlik olmazsa proje duraklatılır (keep-alive bunu önler).
- Nabız `boards` tablosuna yazılır ve bu tablo Realtime'a açık değildir; nabız mesaj kotası yemez.
- Maç içi sohbet veritabanına yazılmaz. 30 günden eski bitmiş maçlar silinir.
- GitHub, 60 gün commit almayan herkese açık depolarda zamanlanmış işleri kapatır.

## Yol haritası

Bitenler:
1. Şema, RLS, oyun fonksiyonları ve testleri
2. Keep-alive iş akışı
3. Supabase kimlik (kayıt, giriş, misafir, hesaba yükseltme)
4. Eşleşme, çevrimiçi maç (yerleştirme, atış, süre, teslim, kopma, rövanş), maç içi sohbet
5. Çevrimiçi durumu, dostlar ve özel mesajlar

Sıradakiler:
1. Supabase projesinde uçtan uca deneme (iki tarayıcıyla maç)
2. Cloudflare Pages yayını
3. Oda kodu akışını gerçek sunucuya taşıma (şu an bot rakiple sahte)
4. Altın ve market alımlarını sunucuya taşıma (şu an cihazda, hileye açık)
5. Google / Discord ile giriş, kullanıcı adıyla giriş (Edge Function gerekir)
6. Arkadaşı maça davet etme
