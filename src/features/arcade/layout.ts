/**
 * Sahne yerleşimi kararları (saf; React/RN bağımlılığı yok, birim testli).
 * Tasarım tuvali: yatayda 1920×1080, dikeyde (dar ekran) 720×1280. Telefon kipinde tuval yok.
 */

export const STAGE_W = 1920;
export const STAGE_H = 1080;

/** Dikey (telefon) tuvali: 720×1280. Yatay: tasarımın 1920×1080'i. */
export const PORTRAIT_W = 720;
export const PORTRAIT_H = 1280;

/** Telefon kipi: pencerenin kısa kenarı bu değere (css px) eşit ya da küçükse. */
export const PHONE_MAX = 600;

export type StageLayout = {
  /** Dikey ekran: her ekranın tek sütunlu mobil yerleşimi kullanılır. */
  portrait: boolean;
  /** İçerik kutusu (tasarım pikseli) */
  W: number;
  H: number;
  /** Tasarım pikseli → ekran pikseli */
  k: number;
  /**
   * Telefon kipi: tasarım tuvali yok, ekran gerçek css pikseliyle mobil uygulama gibi çizilir
   * (mobile.tsx: MScreen, AppBar, alt sekmeler). Tablet ve masaüstünde hep false.
   */
  phone: boolean;
  /** Telefon yan tutuluyor: tam ekran "telefonu dik tut" uyarısı gösterilir. */
  rotate: boolean;
};

/** Cihaz bilgisi: dokunmatik (kaba işaretçi) mi, cihaz yatay mı tutuluyor. */
export type DeviceEnv = { coarse: boolean; landscape: boolean };

export function stageLayout(width: number, height: number, env?: DeviceEnv): StageLayout {
  const coarse = env?.coarse ?? false;
  // Dokunmatik cihazda yön, pencereden değil cihazdan okunur: klavye açılıp pencere kısalınca
  // yerleşim yataya dönmesin.
  const landscape = coarse ? (env?.landscape ?? width > height) : width > height;
  // Yatay pencerede telefon kipi yalnızca dokunmatik cihazda: kısa masaüstü penceresi tuvalde kalır.
  const phone = Math.min(width, height) <= PHONE_MAX && (!landscape || coarse);
  const portrait = phone ? !landscape : height > width;
  const W = portrait ? PORTRAIT_W : STAGE_W;
  const H = portrait ? PORTRAIT_H : STAGE_H;
  return {
    portrait,
    W,
    H,
    k: Math.min(width / W, height / H),
    phone,
    rotate: phone && coarse && landscape,
  };
}
