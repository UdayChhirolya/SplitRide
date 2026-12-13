import { router, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { space } from '@/theme';
import { Icon, Text, useFileUri } from '@/ui';

/** Full-screen photo of a bill or document. Kept on the phone after the first open. */
export default function FileViewer() {
  const { path, title } = useLocalSearchParams<{ path: string; title?: string }>();
  const insets = useSafeAreaInsets();
  const { uri, failed } = useFileUri(path, true);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  return (
    <View style={styles.page}>
      {uri ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="contain" accessibilityLabel={title ?? 'Photo'} />
      ) : (
        <View style={styles.center}>
          {failed ? (
            <>
              <Icon name="cloud-offline-outline" size={32} color="#FFFFFF99" />
              <Text variant="callout" color="#FFFFFFCC" align="center">Couldn’t load it. Connect to the internet once; after that it opens offline.</Text>
            </>
          ) : <ActivityIndicator color="#FFFFFF" />}
        </View>
      )}
      <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
        <Text variant="headline" color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>{title ?? ''}</Text>
        <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
          <Icon name="close" size={20} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: '#000000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xl },
  bar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: 'rgba(0,0,0,0.45)' },
  close: { width: 34, height: 34, borderRadius: 17, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
});
