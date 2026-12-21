import { useCallback, useMemo, useState } from 'react';
import { View, Text, FlatList, Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter, useLocalSearchParams } from 'expo-router';
import { listProducts, isLowStock, type Product } from '../../src/repos';
import { useSession, useRole } from '../../src/session';
import { useCheckoutUI } from '../../src/checkoutUI';
import { can } from '../../src/roles';
import { ProductCard } from '../../src/pos/ProductCard';
import { ScanModal } from '../../src/pos/ScanModal';
import { TabHeader, IconButton, listProps, useTabListInset } from '../../src/pos/Screen';
import { SearchField, Chip, ChipRow, ChipDivider, EmptyState } from '../../src/pos/kit';
import { useTheme, space } from '../../src/theme';
import { AdBanner } from '../../src/pos/AdBanner';

type StockFilter = 'low' | 'out' | null;

export default function Products() {
  const t = useTheme();
  const router = useRouter();
  const listInset = useTabListInset();
  const store = useSession((s) => s.store)!;
  const canEdit = can(useRole(), 'products');
  const [products, setProducts] = useState<Product[]>([]);
  const [query, setQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<StockFilter>(null);
  const [category, setCategory] = useState<string | null>(null); // category id
  const [scanning, setScanning] = useState(false);
  const params = useLocalSearchParams<{ filter?: string }>();

  // salesVersion: checkout is a modal over this tab, so the tab never refocuses —
  // reload after each sale or the cards keep showing pre-sale stock.
  const salesVersion = useCheckoutUI((s) => s.salesVersion);
  useFocusEffect(useCallback(() => { listProducts(store.id).then(setProducts); }, [store.id, salesVersion]));

  // Open straight into a stock filter when arriving from the Home "Needs
  // attention" card, then consume the param so a later tab tap doesn't re-apply it.
  useFocusEffect(useCallback(() => {
    if (params.filter === 'low' || params.filter === 'out') {
      setStockFilter(params.filter);
      router.setParams({ filter: undefined });
    }
  }, [params.filter]));

  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of products) if (p.category_id && p.category_name) seen.set(p.category_id, p.category_name);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [products]);

  const counts = useMemo(() => ({
    low: products.filter(isLowStock).length,
    out: products.filter((p) => p.stock <= 0).length,
  }), [products]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (stockFilter === 'low' && !isLowStock(p)) return false;
      if (stockFilter === 'out' && p.stock > 0) return false;
      if (category && p.category_id !== category) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || (p.barcode ?? '').includes(q) || (p.sku ?? '').toLowerCase().includes(q)
        || (p.category_name ?? '').toLowerCase().includes(q);
    });
  }, [products, query, stockFilter, category]);

  const allOn = stockFilter === null && category === null;
  const reset = () => { setStockFilter(null); setCategory(null); };

  return (
    <View style={[s.root, { backgroundColor: t.bg }]}>
      <TabHeader
        title="Products"
        subtitle={products.length ? `${products.length} items` : undefined}
        right={canEdit ? <IconButton icon="add" label="Add product" filled onPress={() => router.push('/add-product')} /> : undefined}
      >
        <View style={s.controls}>
          <SearchField
            value={query} onChangeText={setQuery} placeholder="Search name, barcode or SKU"
            right={<Pressable onPress={() => setScanning(true)} hitSlop={10} accessibilityLabel="Find a product by barcode"><Ionicons name="barcode-outline" size={20} color={t.accent} /></Pressable>}
          />
          <ChipRow>
            <Chip label="All" on={allOn} onPress={reset} />
            <Chip label="Low stock" count={counts.low || undefined} on={stockFilter === 'low'} onPress={() => setStockFilter(stockFilter === 'low' ? null : 'low')} />
            <Chip label="Out of stock" count={counts.out || undefined} on={stockFilter === 'out'} onPress={() => setStockFilter(stockFilter === 'out' ? null : 'out')} />
            {categories.length > 0 && <ChipDivider />}
            {categories.map((c) => (
              <Chip key={c.id} label={c.name} on={category === c.id} onPress={() => setCategory(category === c.id ? null : c.id)} />
            ))}
          </ChipRow>
        </View>
      </TabHeader>

      {products.length === 0 ? (
        <EmptyState icon="cube-outline" title="No products yet" hint="Add one, or scan a barcode to start."
          action={canEdit ? { label: 'Add product', onPress: () => router.push('/add-product') } : undefined} />
      ) : (
        <FlatList
          {...listProps}
          data={filtered}
          keyExtractor={(p) => p.id}
          numColumns={2}
          contentContainerStyle={{ padding: space.lg, paddingBottom: listInset }}
          columnWrapperStyle={{ gap: space.md }}
          ItemSeparatorComponent={Gap}
          ListEmptyComponent={<Text style={{ color: t.muted, textAlign: 'center', marginTop: 48 }}>No products match.</Text>}
          renderItem={({ item }) => <ProductCard product={item} />}
          ListFooterComponent={<AdBanner />}
        />
      )}

      {/* Barcode here FINDS the product (fills the search) so you can view, edit
          or delete it — selling by scan lives on the Scan tab. */}
      <ScanModal visible={scanning} onClose={() => setScanning(false)} onScan={(code) => { setStockFilter(null); setCategory(null); setQuery(code); }} />
    </View>
  );
}

const Gap = () => <View style={{ height: space.md }} />;

const s = StyleSheet.create({
  root: { flex: 1 },
  controls: { gap: space.md, marginTop: space.xs },
});
