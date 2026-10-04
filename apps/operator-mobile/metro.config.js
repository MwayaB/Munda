const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// expo-sqlite's web implementation ships its SQLite engine as a WASM asset.
// Metro does not include this extension in its default asset list.
config.resolver.assetExts.push('wasm');

// expo-sqlite uses SharedArrayBuffer in its web worker. Browsers expose it only
// in a cross-origin isolated document.
config.server.enhanceMiddleware = (middleware) => (request, response, next) => {
  response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  response.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
  return middleware(request, response, next);
};

module.exports = config;
