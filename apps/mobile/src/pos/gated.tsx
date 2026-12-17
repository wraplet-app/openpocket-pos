/**
 * Route guard for screens a role may not use. The More menu already hides these
 * links, but a screen can still be reached by deep link (openpocketpos://staff)
 * or from another flow, so the screen itself checks the capability too.
 *
 *   export default gated('staff', 'Staff', StaffScreen);
 */
import { type ComponentType } from 'react';
import { View, Text, Pressable } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useRole } from '../session';
import { can, type Capability } from '../roles';
import { useTheme, space, type as ty } from '../theme';
import { Screen } from './Screen';

export function NoAccess({ title, who = 'a manager or owner' }: { title: string; who?: string }) {
  const t = useTheme();
  const router = useRouter();
  return (
    <Screen title={title} scroll={false}>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: t.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="lock-closed-outline" size={28} color={t.muted} />
        </View>
        <Text style={[ty.h2, { color: t.fg, marginTop: space.lg }]}>No access</Text>
        <Text style={[ty.body, { color: t.muted, marginTop: space.xs, textAlign: 'center' }]}>Ask {who} to open this for you.</Text>
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={8} style={{ marginTop: space.xl }}>
          <Text style={{ color: t.accent, fontWeight: '700' }}>Go back</Text>
        </Pressable>
      </View>
    </Screen>
  );
}

export function gated<P extends object>(cap: Capability, title: string, Inner: ComponentType<P>) {
  const ownerOnly = cap === 'staff' || cap === 'sync' || cap === 'shop';
  return function Gated(props: P) {
    const role = useRole();
    return can(role, cap) ? <Inner {...props} /> : <NoAccess title={title} who={ownerOnly ? 'the shop owner' : undefined} />;
  };
}
