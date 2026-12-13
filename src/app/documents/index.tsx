import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DOC_KINDS, daysUntil, docKind, expiryText } from '@/domain/docs';
import { useBikeView, useNow } from '@/hooks/useBikeView';
import { cacheAll } from '@/lib/files';
import { useBike, type BikeDoc } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Badge, Button, Card, FileThumb, Icon, NavBar, Text, openStoredFile } from '@/ui';

/**
 * The bike's papers in one place, for a police check or a breakdown. Files
 * are saved on the phone the first time they load, so they open offline.
 */
export default function Documents() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { documents, mate, hasPartner } = useBikeView();
  const now = useNow(3_600_000);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => { useBike.getState().loadDocuments().catch(() => undefined); }, []);
  // Keep a copy of every file on the phone, so they open without internet.
  useEffect(() => { cacheAll(documents.map((d) => d.filePath).filter((p): p is string => !!p)); }, [documents]);

  const sorted = useMemo(
    () => [...documents].sort((a, b) => DOC_KINDS.findIndex((k) => k.kind === a.kind) - DOC_KINDS.findIndex((k) => k.kind === b.kind)),
    [documents],
  );
  const missing = DOC_KINDS.filter((k) => k.kind !== 'other' && !documents.some((d) => d.kind === k.kind));

  const refresh = () => {
    setRefreshing(true);
    useBike.getState().loadDocuments().catch(() => undefined).finally(() => setRefreshing(false));
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <NavBar title="Documents" action="Add" onAction={() => router.push('/documents/edit')} />
      <ScrollView
        contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.textTertiary} />}
      >
        <View style={[styles.note, { backgroundColor: colors.brandSoft }]}>
          <Icon name="cloud-done-outline" size={18} color={colors.brand} />
          <Text variant="footnote" style={{ flex: 1 }}>
            Saved on this phone after the first open, so they work without internet.{hasPartner ? ` Your licence stays private; ${mate.name} sees the bike’s papers only.` : ''}
          </Text>
        </View>

        {sorted.map((d) => <DocCard key={d.id} doc={d} now={now} />)}

        {missing.length > 0 && (
          <View style={{ gap: space.xs }}>
            <Text variant="footnote" tone="secondary" style={{ paddingHorizontal: space.xxs }}>{sorted.length ? 'Add more' : 'Add your first document'}</Text>
            <View style={styles.quick}>
              {missing.map((k) => (
                <Pressable
                  key={k.kind}
                  onPress={() => router.push({ pathname: '/documents/edit', params: { kind: k.kind } })}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${k.label}`}
                  style={({ pressed }) => [styles.quickItem, { backgroundColor: colors.surface, borderColor: colors.border }, pressed && { opacity: 0.6 }]}
                >
                  <Icon name={k.icon} size={18} color={colors.textSecondary} />
                  <Text variant="subhead">{k.label}</Text>
                  <Icon name="add" size={16} color={colors.brand} />
                </Pressable>
              ))}
            </View>
          </View>
        )}
        {sorted.length === 0 && missing.length === 0 && (
          <Button label="Add document" icon="add" variant="tinted" onPress={() => router.push('/documents/edit')} />
        )}
      </ScrollView>
    </View>
  );
}

function DocCard({ doc, now }: { doc: BikeDoc; now: number }) {
  const { colors } = useTheme();
  const k = docKind(doc.kind);
  const days = doc.expiresOn ? daysUntil(doc.expiresOn, now) : null;
  const tone = days == null ? null : days < 0 ? 'danger' : days <= 30 ? 'warning' : null;
  const open = () => (doc.filePath ? openStoredFile(doc.filePath, doc.fileType, doc.title) : router.push({ pathname: '/documents/edit', params: { id: doc.id } }));
  return (
    <Card style={styles.card}>
      <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`Open ${doc.title}`} style={({ pressed }) => [styles.main, pressed && { opacity: 0.6 }]}>
      {doc.filePath ? (
        <FileThumb path={doc.filePath} type={doc.fileType} title={doc.title} offline inert style={styles.thumb} />
      ) : (
        <View style={[styles.thumb, styles.noFile, { backgroundColor: colors.fill }]}>
          <Icon name={k.icon} size={22} color={colors.textTertiary} />
        </View>
      )}
      <View style={{ flex: 1, gap: 3 }}>
        <View style={styles.titleRow}>
          <Text variant="headline" numberOfLines={1} style={{ flexShrink: 1 }}>{doc.title}</Text>
          {doc.private && <Icon name="lock-closed" size={13} color={colors.textTertiary} />}
        </View>
        {doc.number ? <Text variant="callout" numeric selectable style={{ fontFamily: fonts.semibold, letterSpacing: 0.6 }}>{doc.number}</Text> : null}
        {days != null && (
          tone ? <View style={{ alignSelf: 'flex-start' }}><Badge tone={tone} icon={tone === 'danger' ? 'alert-circle' : 'time-outline'} label={expiryText(days).replace(/^./, (c) => c.toUpperCase())} /></View>
            : <Text variant="footnote" tone="secondary">Valid till {new Date(doc.expiresOn!).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</Text>
        )}
      </View>
      </Pressable>
      <Pressable
        onPress={() => router.push({ pathname: '/documents/edit', params: { id: doc.id } })}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`Edit ${doc.title}`}
        style={[styles.edit, { backgroundColor: colors.fill }]}
      >
        <Icon name="pencil" size={14} color={colors.textSecondary} />
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.lg, gap: space.md },
  note: { flexDirection: 'row', gap: space.xs, padding: space.sm, borderRadius: radius.md, alignItems: 'flex-start' },
  card: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  thumb: { width: 64, height: 64, borderRadius: radius.sm },
  noFile: { alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  edit: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  quickItem: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 44, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
});
