import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { fileUrl, isLocalPath, localCopy, openPdf, pickPhoto, type PickedFile } from '@/lib/files';
import { notify } from '@/lib/confirm';
import { radius, space, useTheme } from '@/theme';
import { Icon } from './Icon';
import { Text } from './Text';

/** Resolves a stored file to something an <Image> can show (saved copy on the phone, or a short-lived link). */
export function useFileUri(path?: string, offline = false) {
  const [state, setState] = useState<{ path?: string; uri: string | null; failed: boolean }>({ uri: null, failed: false });
  useEffect(() => {
    if (!path) return;
    let alive = true;
    (offline ? localCopy(path) : fileUrl(path))
      .then((uri) => { if (alive) setState({ path, uri, failed: false }); })
      .catch(() => { if (alive) setState({ path, uri: null, failed: true }); });
    return () => { alive = false; };
  }, [path, offline]);
  if (!path) return { uri: null, failed: false };
  if (isLocalPath(path)) return { uri: path, failed: false };
  return state.path === path ? state : { uri: null, failed: false };
}

/** Opens a stored file: images in the app's viewer, PDFs in the phone's viewer. */
export function openStoredFile(path: string, type: string | undefined, title: string) {
  if (type === 'application/pdf') {
    openPdf(path, title).catch(() => notify('Could not open', 'Check your internet and try again.'));
    return;
  }
  router.push({ pathname: '/file', params: { path, title } });
}

/** A stored image as a tappable thumbnail. */
export function FileThumb({ path, type, title, style, offline, inert }: { path: string; type?: string; title: string; style?: ViewStyle; offline?: boolean; inert?: boolean }) {
  const { colors } = useTheme();
  const pdf = type === 'application/pdf';
  const { uri, failed } = useFileUri(pdf ? undefined : path, offline);
  return (
    <Pressable
      disabled={inert}
      // Inside another button (a list card), it is just a picture.
      {...(inert ? { role: 'img' as const } : {})}
      onPress={() => openStoredFile(path, type, title)}
      accessibilityRole={inert ? 'image' : 'imagebutton'}
      accessibilityLabel={`Open ${title}`}
      style={({ pressed }) => [styles.thumb, { backgroundColor: colors.fill }, style, pressed && { opacity: 0.8 }]}
    >
      {pdf ? (
        <View style={styles.center}>
          <Icon name="document-text" size={26} color={colors.danger} />
          <Text variant="caption" tone="secondary">PDF</Text>
        </View>
      ) : uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" accessibilityIgnoresInvertColors />
      ) : (
        <View style={styles.center}>
          {failed ? <Icon name="cloud-offline-outline" size={20} color={colors.textTertiary} /> : <ActivityIndicator color={colors.textTertiary} />}
        </View>
      )}
    </Pressable>
  );
}

/**
 * Optional bill photo for a refill. Shows the attached bill, a freshly picked
 * photo, or two quiet buttons to take or choose one.
 */
export function BillPicker({ path, picked, onPick, onClear, busy }: {
  path?: string; picked: PickedFile | null; onPick: (f: PickedFile) => void; onClear: () => void; busy?: boolean;
}) {
  const { colors } = useTheme();
  const choose = async (from: 'camera' | 'library') => {
    try {
      const f = await pickPhoto(from);
      if (f) onPick(f);
    } catch (e) {
      notify('Could not add the photo', e instanceof Error ? e.message : 'Try again.');
    }
  };

  if (path || picked) {
    return (
      <View style={[styles.card, { backgroundColor: colors.surface }]}>
        {picked ? (
          <Image source={{ uri: picked.uri }} style={styles.preview} resizeMode="cover" accessibilityIgnoresInvertColors />
        ) : (
          <FileThumb path={path!} title="Petrol bill" style={styles.preview} />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="headline">{picked ? 'Bill photo ready' : 'Bill attached'}</Text>
          <Text variant="footnote" tone="secondary">{picked ? 'It uploads when you save.' : 'Both riders can open it. Tap to view.'}</Text>
        </View>
        {busy ? <ActivityIndicator color={colors.brand} /> : picked ? (
          <Pressable onPress={onClear} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove photo">
            <Icon name="close-circle" size={22} color={colors.textTertiary} />
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={[styles.card, styles.empty, { borderColor: colors.border }]}>
      <View style={[styles.icon, { backgroundColor: colors.fill }]}><Icon name="receipt-outline" size={18} color={colors.textSecondary} /></View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="callout">Bill photo</Text>
        <Text variant="footnote" tone="secondary">Optional. Proof for both of you.</Text>
      </View>
      <Pressable onPress={() => choose('camera')} hitSlop={6} accessibilityRole="button" accessibilityLabel="Take a photo of the bill" style={[styles.pill, { backgroundColor: colors.brandSoft }]}>
        <Icon name="camera" size={16} color={colors.brand} />
      </Pressable>
      <Pressable onPress={() => choose('library')} hitSlop={6} accessibilityRole="button" accessibilityLabel="Choose a bill photo" style={[styles.pill, { backgroundColor: colors.fill }]}>
        <Icon name="images-outline" size={16} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  thumb: { width: 56, height: 56, borderRadius: radius.sm, overflow: 'hidden' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 },
  card: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.lg },
  empty: { borderWidth: 1, borderStyle: 'dashed' },
  preview: { width: 52, height: 52, borderRadius: radius.sm },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pill: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
});
