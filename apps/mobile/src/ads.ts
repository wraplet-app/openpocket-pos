import { Platform } from 'react-native';
import Constants from 'expo-constants';
import { create } from 'zustand';
import { hasConfirmedPlan } from './subscription';

/*
 * Small banner ads for the free plan. Paid (cloud backup) users never see them.
 *
 * - EU/UK/US-state privacy: Google's consent form (UMP) runs before any ad request;
 *   ads load only when it says canRequestAds.
 * - Dev builds use Google's test banner. Release builds show nothing until a real
 *   ad unit id is set in app.json → expo.extra.ads.bannerAndroid / bannerIos.
 * - The native module is loaded lazily so a build without it just shows no ads.
 */

let Ads: any = null;
let triedLoad = false;
function ads(): any {
  if (triedLoad) return Ads;
  triedLoad = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    Ads = require('react-native-google-mobile-ads');
  } catch { Ads = null; }
  return Ads;
}

/** The banner unit id for this build, or null when ads must not show. */
export function bannerUnitId(): string | null {
  const m = ads();
  if (!m) return null;
  if (__DEV__) return m.TestIds.BANNER;
  const cfg = (Constants.expoConfig?.extra as { ads?: { bannerAndroid?: string; bannerIos?: string } } | undefined)?.ads;
  const id = Platform.OS === 'ios' ? cfg?.bannerIos : cfg?.bannerAndroid;
  return id?.trim() ? id.trim() : null;
}

interface AdsState {
  /** null until the subscription check finishes: no ads flash for paying users. */
  adFree: boolean | null;
  canRequestAds: boolean;
  privacyOptionsRequired: boolean;
  refreshPlan: () => Promise<void>;
}

export const useAds = create<AdsState>((set) => ({
  adFree: null,
  canRequestAds: false,
  privacyOptionsRequired: false,
  refreshPlan: async () => { set({ adFree: await hasConfirmedPlan() }); },
}));

let started = false;
/** Call once at app start: check the plan, ask for consent where the law needs it, then start the SDK. */
export async function initAds(): Promise<void> {
  if (started) return;
  started = true;
  await useAds.getState().refreshPlan();
  const m = ads();
  if (!m || useAds.getState().adFree || !bannerUnitId()) return; // paid users never see the consent form either
  try {
    const info = await m.AdsConsent.gatherConsent();
    useAds.setState({
      canRequestAds: !!info.canRequestAds,
      privacyOptionsRequired: info.privacyOptionsRequirementStatus === m.AdsConsentPrivacyOptionsRequirementStatus.REQUIRED,
    });
    if (info.canRequestAds) await m.default().initialize();
  } catch {
    // Consent or SDK failure: no ads this session rather than ads without consent.
    useAds.setState({ canRequestAds: false });
  }
}

/** "Privacy & ad choices" — lets EU users change their consent later (Google requires this entry). */
export async function showAdPrivacyOptions(): Promise<void> {
  const m = ads();
  if (!m) return;
  const info = await m.AdsConsent.showPrivacyOptionsForm();
  useAds.setState({ canRequestAds: !!info.canRequestAds });
}

/** The native BannerAd component and size, or null without the native module. */
export function bannerParts(): { BannerAd: any; size: string } | null {
  const m = ads();
  return m ? { BannerAd: m.BannerAd, size: m.BannerAdSize.BANNER } : null; // fixed 320x50: the smallest standard banner
}
