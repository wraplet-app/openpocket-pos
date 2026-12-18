import { useEffect, useState } from 'react';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { showAlert } from '../src/pos/alert';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { billingAvailable, getMonthlyPlan, purchaseMonthly, restorePurchases, devUnlock, type Plan } from '../src/subscription';
import { useTheme, space, radius } from '../src/theme';
import { Screen } from '../src/pos/Screen';
import { PrimaryButton } from '../src/pos/kit';
import { gated } from '../src/pos/gated';
import { useAds } from '../src/ads';

const BENEFITS = [
  { icon: 'cloud-done-outline', title: 'Automatic cloud backup', sub: 'Your shop is safe if the phone is lost or broken.' },
  { icon: 'sync-outline', title: 'Sync across devices', sub: 'Sell from two phones or a counter and back office at once.' },
  { icon: 'phone-portrait-outline', title: 'Restore on a new phone', sub: 'Sign in and pull everything down in seconds.' },
  { icon: 'eye-off-outline', title: 'No ads', sub: 'A clean screen with nothing between you and your customers.' },
] as const;

export default gated('sync', 'Cloud backup', Paywall);

function Paywall() {
  const t = useTheme();
  const router = useRouter();
  const [plan, setPlan] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);
  const available = billingAvailable();

  useEffect(() => { if (available) getMonthlyPlan().then(setPlan); }, [available]);

  const priceLabel = plan ? `${plan.priceString}/month` : '$2/month';

  const subscribe = async () => {
    if (!plan || busy) return;
    setBusy(true);
    try {
      const ok = await purchaseMonthly(plan);
      if (ok) { await useAds.getState().refreshPlan(); router.replace('/cloud-sync'); } // ads go away at once
      else showAlert('Not completed', 'The purchase did not finish. You have not been charged.');
    } catch (e: any) {
      if (!e?.userCancelled) showAlert('Purchase failed', e?.message ?? 'Please try again.');
    } finally { setBusy(false); }
  };

  const restore = async () => {
    setBusy(true);
    try {
      const ok = await restorePurchases();
      if (ok) { await useAds.getState().refreshPlan(); router.replace('/cloud-sync'); }
      else showAlert('Nothing to restore', 'No active cloud-sync subscription was found on this account.');
    } finally { setBusy(false); }
  };

  return (
    <Screen title="Cloud backup" subtitle="Back up & sync across your devices">
      <View style={[s.hero, { backgroundColor: t.accent }]}>
        <Ionicons name="cloud-outline" size={40} color={t.accentFg} />
        <Text style={{ color: t.accentFg, fontWeight: '800', fontSize: 24, marginTop: 10 }}>{priceLabel}</Text>
        <Text style={{ color: t.accentFg, opacity: 0.9, marginTop: 2 }}>Cancel anytime. Offline selling stays free.</Text>
      </View>

      <View style={{ marginTop: space.xl, gap: space.md }}>
        {BENEFITS.map((b) => (
          <View key={b.title} style={s.benefit}>
            <View style={[s.bIcon, { backgroundColor: t.accentSoft }]}><Ionicons name={b.icon} size={20} color={t.accent} /></View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ color: t.fg, fontWeight: '700' }}>{b.title}</Text>
              <Text style={{ color: t.muted, fontSize: 13, marginTop: 2 }}>{b.sub}</Text>
            </View>
          </View>
        ))}
      </View>

      {available ? (
        <>
          <View style={{ marginTop: space.xxl }}>
            <PrimaryButton label={busy ? 'Please wait…' : `Subscribe · ${priceLabel}`} onPress={subscribe} busy={busy} disabled={!plan} />
          </View>
          <Pressable onPress={restore} disabled={busy} style={{ alignSelf: 'center', marginTop: space.lg }} hitSlop={10}>
            <Text style={{ color: t.accent, fontWeight: '700' }}>Restore purchase</Text>
          </Pressable>
        </>
      ) : (
        <View style={[s.note, { backgroundColor: t.accentSoft, marginTop: space.xxl }]}>
          <Ionicons name="construct-outline" size={18} color={t.accent} />
          <Text style={{ color: t.fg, marginLeft: 8, flex: 1, fontSize: 13 }}>
            Cloud backup is free to use right now — paid plans are coming soon. Offline selling always stays free.
          </Text>
        </View>
      )}

      {__DEV__ && (
        <Pressable onPress={() => { devUnlock(); useAds.getState().refreshPlan(); router.replace('/cloud-sync'); }} style={{ alignSelf: 'center', marginTop: space.xl }} hitSlop={10}>
          <Text style={{ color: t.muted, fontWeight: '600' }}>Unlock for testing (dev)</Text>
        </Pressable>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  hero: { alignItems: 'center', borderRadius: radius.xl, paddingVertical: space.xxl, paddingHorizontal: space.lg },
  benefit: { flexDirection: 'row', alignItems: 'center' },
  bIcon: { width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  note: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.lg, padding: 14 },
});
