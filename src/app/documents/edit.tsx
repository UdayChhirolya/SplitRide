import { router, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DOC_KINDS, docKind } from '@/domain/docs';
import { useBikeView } from '@/hooks/useBikeView';
import type { DocKind } from '@/lib/api';
import { confirm, notify } from '@/lib/confirm';
import { pickDocumentFile, pickPhoto, type PickedFile } from '@/lib/files';
import { useBike } from '@/store/bike';
import { fonts, radius, space, useTheme } from '@/theme';
import { Button, DateField, FileThumb, Icon, NavBar, Text } from '@/ui';

/** Add or edit one document: what it is, its number, when it expires, and a photo or PDF. */
export default function DocumentEdit() {
  const { id, kind: kindParam } = useLocalSearchParams<{ id?: string; kind?: DocKind }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { documents, mate, hasPartner } = useBikeView();
  const editing = id ? documents.find((d) => d.id === id) : undefined;
  const startKind: DocKind = editing?.kind ?? kindParam ?? 'rc';

  const [kind, setKind] = useState<DocKind>(startKind);
  const [title, setTitle] = useState(editing?.title ?? docKind(startKind).label);
  const [titleTouched, setTitleTouched] = useState(!!editing);
  const [number, setNumber] = useState(editing?.number ?? '');
  const [expires, setExpires] = useState(editing?.expiresOn ?? '');
  const [priv, setPriv] = useState(editing?.private ?? docKind(startKind).private);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [saving, setSaving] = useState(false);

  const pickKind = (k: DocKind) => {
    setKind(k);
    if (!titleTouched) setTitle(docKind(k).label);
    if (!editing) setPriv(docKind(k).private);
  };
  const choose = async (from: 'camera' | 'library' | 'files') => {
    try {
      const f = from === 'files' ? await pickDocumentFile() : await pickPhoto(from);
      if (f) setFile(f);
    } catch (e) {
      notify('Could not add the file', e instanceof Error ? e.message : 'Try again.');
    }
  };

  const canSave = title.trim().length > 0 && !saving;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/documents'));
  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      await useBike.getState().saveDocument({
        id: editing?.id, kind, title: title.trim(), number: number.trim() || undefined,
        expiresOn: expires || undefined, private: priv, file: file ?? undefined,
      });
      if (Platform.OS !== 'web') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      close();
    } catch (e) {
      setSaving(false);
      notify('Could not save', e instanceof Error ? e.message : 'Try again.');
    }
  };
  const remove = () => {
    if (!editing) return;
    confirm(`Delete ${editing.title}?`, editing.private ? 'It is removed from this phone and the app.' : 'It is removed for both riders. The change history keeps a note of it.', 'Delete', () => {
      useBike.getState().deleteDocument(editing.id).then(close).catch((e) => notify('Could not delete', e instanceof Error ? e.message : 'Try again.'));
    });
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <NavBar title={editing ? 'Edit document' : 'Add document'} back="Cancel" action="Save" actionDisabled={!canSave} onAction={save} />
      <ScrollView contentContainerStyle={[styles.page, { paddingBottom: insets.bottom + space.xxxl }]} keyboardShouldPersistTaps="handled">
        <View style={styles.kinds}>
          {DOC_KINDS.map((k) => {
            const on = k.kind === kind;
            return (
              <Pressable key={k.kind} onPress={() => pickKind(k.kind)} accessibilityRole="button" accessibilityState={{ selected: on }}
                style={[styles.kind, { backgroundColor: on ? colors.text : colors.surface, borderColor: on ? colors.text : colors.border }]}>
                <Icon name={k.icon} size={16} color={on ? colors.background : colors.textSecondary} />
                <Text variant="subhead" color={on ? colors.background : colors.text}>{k.label}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.fileArea}>
          {file ? (
            file.type === 'application/pdf'
              ? <View style={[styles.preview, styles.center, { backgroundColor: colors.fill }]}><Icon name="document-text" size={28} color={colors.danger} /><Text variant="caption" tone="secondary" numberOfLines={1}>{file.name ?? 'PDF'}</Text></View>
              : <Image source={{ uri: file.uri }} style={styles.preview} resizeMode="cover" accessibilityIgnoresInvertColors />
          ) : editing?.filePath ? (
            <FileThumb path={editing.filePath} type={editing.fileType} title={editing.title} offline style={styles.preview} />
          ) : (
            <View style={[styles.preview, styles.center, { backgroundColor: colors.fill }]}>
              <Icon name={docKind(kind).icon} size={30} color={colors.textTertiary} />
              <Text variant="caption" tone="tertiary">No file yet</Text>
            </View>
          )}
          <View style={{ flex: 1, gap: space.xs }}>
            <Text variant="footnote" tone="secondary">{file || editing?.filePath ? 'Replace with' : 'Add a photo or PDF (optional)'}</Text>
            <FileButton icon="camera" label="Camera" onPress={() => choose('camera')} />
            <FileButton icon="images-outline" label="Gallery" onPress={() => choose('library')} />
            <FileButton icon="folder-open-outline" label="PDF or file" onPress={() => choose('files')} />
          </View>
        </View>

        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">Name</Text>
          <TextInput value={title} onChangeText={(t) => { setTitle(t); setTitleTouched(true); }} maxLength={40}
            placeholderTextColor={colors.textTertiary} style={[styles.text, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text }]} />
        </View>
        <View style={{ gap: space.xs }}>
          <Text variant="footnote" tone="secondary">{kind === 'plate' ? 'Registration number' : kind === 'insurance' ? 'Policy number' : 'Number'} (optional)</Text>
          <TextInput value={number} onChangeText={setNumber} maxLength={40} autoCapitalize="characters"
            placeholder={kind === 'plate' ? 'e.g. DL 5S CK 2217' : kind === 'licence' ? 'e.g. DL-0420110012345' : ''}
            placeholderTextColor={colors.textTertiary} style={[styles.text, { backgroundColor: colors.surface, borderColor: colors.border, color: colors.text, fontFamily: fonts.semibold }]} />
        </View>
        {kind !== 'plate' && (
          <DateField label="Valid till (optional)" value={expires} onChange={setExpires} hint="You’ll see a reminder here 30 days before it expires." />
        )}

        {hasPartner && (
          <Pressable onPress={() => setPriv((p) => !p)} accessibilityRole="switch" accessibilityState={{ checked: priv }} style={[styles.toggle, { backgroundColor: colors.surface }]}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text variant="headline">Only me</Text>
              <Text variant="footnote" tone="secondary">{priv ? `${mate.name} can’t see this.` : `${mate.name} can see this too.`}</Text>
            </View>
            <Switch value={priv} onValueChange={setPriv} trackColor={{ true: colors.brand, false: colors.fillStrong }} thumbColor="#FFFFFF" />
          </Pressable>
        )}

        {editing && <Button label="Delete document" variant="plain" size="md" onPress={remove} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function FileButton({ icon, label, onPress }: { icon: 'camera' | 'images-outline' | 'folder-open-outline'; label: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => [styles.fileBtn, { backgroundColor: colors.surface }, pressed && { opacity: 0.6 }]}>
      <Icon name={icon} size={16} color={colors.brand} />
      <Text variant="subhead">{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { padding: space.xl, gap: space.xl },
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  kind: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  fileArea: { flexDirection: 'row', gap: space.md, alignItems: 'stretch' },
  preview: { width: 128, height: 150, borderRadius: radius.md, overflow: 'hidden' },
  center: { alignItems: 'center', justifyContent: 'center', gap: 4, padding: space.xs },
  fileBtn: { flexDirection: 'row', alignItems: 'center', gap: space.xs, height: 38, paddingHorizontal: space.sm, borderRadius: radius.sm },
  text: { height: 52, borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space.md, fontFamily: fonts.regular, fontSize: 17, outlineStyle: 'none' } as never,
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.lg },
});
