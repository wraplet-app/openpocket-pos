import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as FileSystem from 'expo-file-system/legacy';
import { create } from 'zustand';
import { hasConfirmedPlan } from './subscription';
import { showAlert } from './pos/alert';

/*
 * Small banner ads for the free plan, served by Unity LevelPlay. Paid (cloud
 * backup) users never see them.
 *
 * - Privacy: in Europe (EEA/UK/CH) the user is asked once, before any ad loads,
 *   whether ads may be personalised. "No" (or dismissing) still shows ads, just
 *   non-personalised. Anyone can change it under More → Privacy & ad choices;
 *   "No" also sets the US "do not sell" (CCPA) flag.
 * - Dev builds use Unity's public demo keys. Release builds show nothing until
 *   real keys are set in app.json → expo.extra.ads.
 * - The native module is loaded lazily so a build without it just shows no ads.
 */

// Unity's demo keys from its official React Native example app (test only).
const DEMO = { appKey: '25b63cf85', banner: '4fpetq4lhe5lsw3e' };

let LP: any = null;
let triedLoad = false;
function lp(): any {
  if (triedLoad) return LP;
  triedLoad = true;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    LP = require('unity-levelplay-mediation');
  } catch { LP = null; }
  return LP;
}

function keys(): { appKey: string; banner: string } | null {
  if (__DEV__) return DEMO;
  type Cfg = { appKeyAndroid?: string; bannerAndroid?: string; appKeyIos?: string; bannerIos?: string };
  const c = (Constants.expoConfig?.extra as { ads?: Cfg } | undefined)?.ads;
  const appKey = (Platform.OS === 'ios' ? c?.appKeyIos : c?.appKeyAndroid)?.trim();
  const banner = (Platform.OS === 'ios' ? c?.bannerIos : c?.bannerAndroid)?.trim();
  return appKey && banner ? { appKey, banner } : null;
}

/** The banner ad unit id for this build, or null when ads must not show. */
export function bannerUnitId(): string | null {
  return lp() ? keys()?.banner ?? null : null;
}

/** The native banner view and size, or null without the native module. */
export function bannerParts(): { BannerView: any; size: { width: number; height: number } } | null {
  const m = lp();
  return m ? { BannerView: m.LevelPlayBannerAdView, size: m.LevelPlayAdSize.BANNER } : null;
}

// ponytail: region from timezone/locale, no IP lookup. A traveller may be asked
// when not needed (harmless) or not asked; More → Privacy & ad choices covers both.
const EUROPE = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH'.split(' '));
export function inEurope(): boolean {
  try {
    const o = Intl.DateTimeFormat().resolvedOptions();
    if (o.timeZone?.startsWith('Europe/')) return true;
    const region = o.locale?.split(/[-_]/).find((p, i) => i > 0 && /^[A-Z]{2}$/.test(p));
    return !!region && EUROPE.has(region);
  } catch { return false; }
}

type Choice = 'personalised' | 'non_personalised';
const CHOICE_FILE = FileSystem.documentDirectory + 'ad-consent.json';
async function readChoice(): Promise<Choice | null> {
  try {
    const v = JSON.parse(await FileSystem.readAsStringAsync(CHOICE_FILE)).choice;
    return v === 'personalised' || v === 'non_personalised' ? v : null;
  } catch { return null; }
}

interface AdsState {
  /** null until the subscription check finishes: no ads flash for paying users. */
  adFree: boolean | null;
  /** True once the SDK is initialised and banners may load. */
  canRequestAds: boolean;
  /** Free user in Europe who hasn't answered yet: the first banner asks. */
  needsConsent: boolean;
  /** Show "Privacy & ad choices" in More (free users with ads available). */
  privacyOptionsRequired: boolean;
  refreshPlan: () => Promise<void>;
}

export const useAds = create<AdsState>((set) => ({
  adFree: null,
  canRequestAds: false,
  needsConsent: false,
  privacyOptionsRequired: false,
  refreshPlan: async () => { set({ adFree: await hasConfirmedPlan() }); },
}));

let sdkStarted = false;
/** Pass the choice to every ad network, then start the SDK once. */
async function apply(choice: Choice): Promise<void> {
  const m = lp();
  const k = keys();
  if (!m || !k) return;
  const ok = choice === 'personalised';
  await m.LevelPlayPrivacySettings.setGDPRConsent(ok);
  await m.LevelPlayPrivacySettings.setCCPA(!ok); // true = opted out of "sale"
  if (sdkStarted) return;
  sdkStarted = true;
  const req = m.LevelPlayInitRequest.builder(k.appKey).build();
  await m.LevelPlay.init(req, {
    onInitSuccess: () => useAds.setState({ canRequestAds: true }),
    onInitFailed: () => { sdkStarted = false; useAds.setState({ canRequestAds: false }); },
  });
}

let started = false;
/** Call once at app start. Europe waits for the user's answer before any ad loads. */
export async function initAds(): Promise<void> {
  if (started) return;
  started = true;
  await useAds.getState().refreshPlan();
  if (useAds.getState().adFree || !bannerUnitId()) return; // paid users are never asked either
  useAds.setState({ privacyOptionsRequired: true });
  const choice = await readChoice();
  if (choice) return apply(choice).catch(() => {});
  if (inEurope()) { useAds.setState({ needsConsent: true }); return; }
  return apply('personalised').catch(() => {});
}

let asking = false;
/** Ask how ads may use data; saves the answer and applies it. Also used from More. */
export function showAdPrivacyOptions(): Promise<void> {
  if (asking) return Promise.resolve();
  asking = true;
  return new Promise((resolve) => {
    const answer = (choice: Choice) => {
      asking = false;
      useAds.setState({ needsConsent: false });
      FileSystem.writeAsStringAsync(CHOICE_FILE, JSON.stringify({ choice, at: new Date().toISOString() }))
        .catch(() => {})
        .then(() => apply(choice))
        .catch(() => {})
        .finally(resolve);
    };
    showAlert(
      'Ads in the free version',
      "OpenPocket shows a few small ads from Unity and its ad partners. May they use your device's advertising ID to show ads that suit you?\n\nYou see the same number of ads either way, and none of your shop data is shared. Change this any time under More → Privacy & ad choices. Cloud backup removes ads.",
      [
        { text: 'No, thanks', style: 'cancel', onPress: () => answer('non_personalised') },
        { text: 'Allow', onPress: () => answer('personalised') },
      ],
    );
  });
}
