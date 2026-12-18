import { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, Modal, KeyboardAvoidingView, Platform, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { adjustStock, STOCK_REASON_LABEL, type StockReason } from '../repos';
import { showAlert } from './alert';
import { useTheme, space, radius } from '../theme';
import { Chip, PrimaryButton } from './kit';

const REASONS: StockReason[] = ['recount', 'damaged', 'lost', 'other'];

/** Correct a product's stock to what is actually on the shelf. */
export function StockAdjustModal({ visible, onClose, onDone, storeId, productId, productName, current, unit }: {
  visible: boolean; onClose: () => void; onDone: (newStock: number) => void;
  storeId: string; productId: string; productName: string; current: number; unit: string;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [count, setCount] = useState(String(current));
  const [reason, setReason] = useState<StockReason>('recount');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => { if (visible) { setCount(String(current)); setReason('recount'); setNote(''); } }, [visible, current]);

  const n = Number(count.trim());
  const valid = count.trim() !== '' && Number.isInteger(n) && n >= 0;
  const delta = valid ? n - current : 0;

  const save = async () => {
    if (!valid || delta === 0 || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    try {
      await adjustStock(storeId, productId, n, reason, note);
      onDone(n);
      onClose();
    } catch (e) {
      showAlert('Could not adjust stock', e instanceof Error ? e.message : String(e));
    } finally { busyRef.current = false; setBusy(false); }
  };

  const change = !valid ? 'Enter a whole number' : delta === 0 ? 'No change' : `${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${unit}`;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView style={s.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <View style={[s.sheet, { backgroundColor: t.panel, paddingBottom: insets.bottom + space.xl }]}>
          <View style={[s.grabber, { backgroundColor: t.line }]} />
          <View style={s.head}>
            <Text style={{ color: t.fg, fontSize: 19, fontWeight: '800', flex: 1 }} numberOfLines={1}>Adjust stock</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close"><Ionicons name="close" size={24} color={t.muted} /></Pressable>
          </View>
          <Text style={{ color: t.muted, marginTop: 4 }} numberOfLines={2}>{productName} · now {current} {unit}</Text>

          <Text style={[s.label, { color: t.muted }]}>Actual count on the shelf</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <TextInput value={count} onChangeText={setCount} keyboardType="number-pad" selectTextOnFocus
              accessibilityLabel="Actual stock count"
              style={[s.input, { color: t.fg, borderColor: t.line, backgroundColor: t.bg }]} />
            <Text style={{ color: !valid ? t.danger : delta < 0 ? t.warn : delta > 0 ? t.ok : t.muted, fontWeight: '800', fontSize: 16 }}>{change}</Text>
          </View>

          <Text style={[s.label, { color: t.muted }]}>Reason</Text>
          <View style={s.wrap}>
            {REASONS.map((r) => <Chip key={r} label={STOCK_REASON_LABEL[r]} on={reason === r} onPress={() => setReason(r)} />)}
          </View>

          <Text style={[s.label, { color: t.muted }]}>Note (optional)</Text>
          <TextInput value={note} onChangeText={setNote} placeholder="e.g. expired, broken in transit" placeholderTextColor={t.muted}
            style={[s.input, { color: t.fg, borderColor: t.line, backgroundColor: t.bg, flex: undefined }]} />

          <View style={{ marginTop: space.xl }}>
            <PrimaryButton label={delta === 0 ? 'Save' : `Save · ${change}`} icon="checkmark" onPress={save} busy={busy} disabled={!valid || delta === 0} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: space.xl, paddingTop: space.md },
  grabber: { width: 40, height: 5, borderRadius: 3, alignSelf: 'center', marginBottom: space.md },
  head: { flexDirection: 'row', alignItems: 'center' },
  label: { fontSize: 13, fontWeight: '600', marginTop: space.lg, marginBottom: space.sm },
  input: { flex: 1, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 12, fontSize: 18 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
