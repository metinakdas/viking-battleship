// https://docs.expo.dev/guides/customizing-metro/
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

/**
 * Web paketinden react-native-reanimated çıkarılır (paketin ~%25'i, ~730 KB).
 * Uygulama kodu onu kullanmıyor; react-native-gesture-handler yalnızca kuruluysa
 * `try { require('react-native-reanimated') }` ile alıyor ve boş modülde kendi JS
 * uygulamasına düşüyor. Yerel (iOS/Android) paketler değişmez.
 */
const isReanimated = (name) =>
  name === 'react-native-reanimated' || name.startsWith('react-native-reanimated/');

const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && isReanimated(moduleName)) return { type: 'empty' };
  return (upstream ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
