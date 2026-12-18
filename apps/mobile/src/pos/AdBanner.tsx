import { useState } from 'react';
import { View, Text } from 'react-native';
import { useAds, bannerUnitId, bannerParts } from '../ads';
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
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const unitId = bannerUnitId();
  const parts = bannerParts();
  if (adFree !== false || !canRequestAds || !unitId || !parts || failed) return null;
  const { BannerAd, size } = parts;
  return (
    <View style={{ alignItems: 'center', marginTop: space.lg }}>
      {loaded && <Text style={{ color: t.faint, fontSize: 10, alignSelf: 'flex-start', marginBottom: 4 }}>Ad · remove with Cloud backup</Text>}
      <BannerAd unitId={unitId} size={size} onAdLoaded={() => setLoaded(true)} onAdFailedToLoad={() => setFailed(true)} />
    </View>
  );
}
