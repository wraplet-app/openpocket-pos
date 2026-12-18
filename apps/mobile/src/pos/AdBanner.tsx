import { useEffect, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import { useAds, bannerUnitId, bannerParts, showAdPrivacyOptions } from '../ads';
import { useTheme, space } from '../theme';

/**
 * One small banner for free-plan users. Renders nothing for paid users, before
 * consent, without an ad unit id, or when no ad fills (no empty grey box).
 * Never place it on checkout, scan or receipt screens.
 */
export function AdBanner() {
  const t = useTheme();
  const adFree = useAds((s) => s.adFree);
  const canRequestAds = useAds((s) => s.canRequestAds);
  const needsConsent = useAds((s) => s.needsConsent);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<any>(null);
  const requested = useRef(false);
  const unitId = bannerUnitId();
  const parts = bannerParts();

  // Europe: the first screen that would show an ad asks first.
  useEffect(() => {
    if (adFree === false && needsConsent) showAdPrivacyOptions();
  }, [adFree, needsConsent]);
  useEffect(() => () => ref.current?.destroy?.(), []);

  if (adFree !== false || !canRequestAds || !unitId || !parts || failed) return null;
  const { BannerView, size } = parts;
  return (
    <View style={{ alignItems: 'center', marginTop: space.lg }}>
      {loaded && <Text style={{ color: t.faint, fontSize: 10, alignSelf: 'flex-start', marginBottom: 4 }}>Ad · remove with Cloud backup</Text>}
      <BannerView
        ref={ref}
        adUnitId={unitId}
        adSize={size}
        placementName={null}
        listener={{ onAdLoaded: () => setLoaded(true), onAdLoadFailed: () => setFailed(true) }}
        style={{ width: size.width, height: size.height }}
        onLayout={() => { if (!requested.current) { requested.current = true; ref.current?.loadAd(); } }}
      />
    </View>
  );
}
