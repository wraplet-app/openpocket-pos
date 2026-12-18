// Unity LevelPlay's core SDK has no ad networks of its own: add the Unity Ads
// network (adapter + SDK) and the Play services libraries it reads the
// advertising ID from. Same lines as Unity's React Native example app.
// ponytail: "+" versions track Unity's latest 5.x/4.x; pin them if a release
// ever needs to be reproducible byte for byte.
const { withAppBuildGradle } = require('expo/config-plugins');

const DEPS = [
  "implementation 'com.google.android.gms:play-services-appset:16.1.0'",
  "implementation 'com.google.android.gms:play-services-ads-identifier:18.2.0'",
  "implementation 'com.unity3d.ads-mediation:unityads-adapter:5.+'",
  "implementation 'com.unity3d.ads:unity-ads:4.+'",
];

module.exports = function withLevelPlayAdapters(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    const missing = DEPS.filter((d) => !src.includes(d));
    if (missing.length) {
      src = src.replace(/^dependencies\s*\{/m, (m) => `${m}\n    // LevelPlay ad networks (plugins/withLevelPlayAdapters.js)\n    ${missing.join('\n    ')}`);
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
