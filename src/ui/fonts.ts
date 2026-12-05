/**
 * useFonts'a verilen harita. Anahtarlar arcade/theme.ts'teki FONT aile adlarıyla aynı olmalı.
 *
 * Font dosyaları projenin kendi assets/fonts klasöründe durur: paketten (node_modules) içe
 * aktarılınca web dışa aktarımı onları dist/assets/node_modules altına koyar ve Cloudflare Pages
 * node_modules klasörlerini yüklemez; canlı sitede fontlar açılmaz, tarayıcı yedek fonta düşer.
 * İkisi de SIL Open Font License 1.1 (assets/fonts/OFL-*.txt).
 */
export const fontMap = {
  PressStart2P_400Regular: require('../../assets/fonts/PressStart2P_400Regular.ttf'),
  VT323_400Regular: require('../../assets/fonts/VT323_400Regular.ttf'),
};
