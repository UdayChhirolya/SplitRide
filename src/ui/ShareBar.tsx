import * as Haptics from 'expo-haptics';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { StoryShare } from '../../modules/story-share';
import { notify } from '@/lib/confirm';
import { fonts, space, useTheme } from '@/theme';
import { Icon, type IconName } from './Icon';
import { Text } from './Text';

type Target = 'instagram' | 'whatsapp' | 'save' | 'more';

// A Meta (Facebook) App ID is public, not a secret. With it, Instagram opens
// straight on the story editor; without it we use Instagram's own story share.
const META_APP_ID = process.env.EXPO_PUBLIC_META_APP_ID || null;
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 14);

/**
 * One tap to where people actually post: Instagram Story, WhatsApp Status,
 * the gallery, or anything else. `make` draws the image and returns its file.
 */
export function ShareBar({ make, fileName, disabled }: { make: () => Promise<string>; fileName: string; disabled?: boolean }) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState<Target | null>(null);
  const [saved, setSaved] = useState(false);

  const go = async (t: Target) => {
    if (Platform.OS === 'web') { notify('Works in the app', 'Sharing an image works on the phone.'); return; }
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
    setBusy(t);
    try {
      const uri = await make();
      const sheet = () => Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share', UTI: 'public.png' });
      if (t === 'more' || !StoryShare) await sheet();
      else if (t === 'instagram') {
        if (!(await StoryShare.toInstagramStory(uri, META_APP_ID))) { notify('Instagram is not on this phone', 'Pick another app to share to.'); await sheet(); }
      } else if (t === 'whatsapp') {
        if (!(await StoryShare.toWhatsApp(uri, null))) { notify('WhatsApp is not on this phone', 'Pick another app to share to.'); await sheet(); }
      } else if (await StoryShare.saveToGallery(uri, `${fileName}-${stamp()}.png`)) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        setSaved(true);
        setTimeout(() => setSaved(false), 2200);
      } else await sheet();
    } catch (e) {
      notify('Could not make the image', e instanceof Error ? e.message : 'Try again.');
    }
    setBusy(null);
  };

  const items: { t: Target; icon: IconName; label: string; tint: string }[] = [
    { t: 'instagram', icon: 'logo-instagram', label: 'Story', tint: '#E1306C' },
    { t: 'whatsapp', icon: 'logo-whatsapp', label: 'Status', tint: '#25D366' },
    { t: 'save', icon: saved ? 'checkmark' : 'arrow-down', label: saved ? 'Saved' : 'Save', tint: saved ? colors.brand : colors.text },
    { t: 'more', icon: 'ellipsis-horizontal', label: 'More', tint: colors.text },
  ];
  return (
    <View style={styles.row}>
      {items.map((it) => (
        <Pressable key={it.t} onPress={() => go(it.t)} disabled={disabled || !!busy} accessibilityRole="button" accessibilityLabel={it.t === 'instagram' ? 'Share to Instagram Story' : it.t === 'whatsapp' ? 'Share to WhatsApp Status' : it.t === 'save' ? 'Save to gallery' : 'More ways to share'}
          style={({ pressed }) => [styles.item, { opacity: disabled ? 0.5 : 1, transform: [{ scale: pressed ? 0.94 : 1 }] }]}>
          <View style={[styles.circle, { backgroundColor: colors.surface, borderColor: colors.separator }]}>
            {busy === it.t ? <ActivityIndicator size="small" color={it.tint} />
              : <Icon name={it.icon} size={20} color={it.tint} />}
          </View>
          <Text tone="secondary" style={{ fontFamily: fonts.medium, fontSize: 11, lineHeight: 13 }}>{it.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'center', gap: space.xl },
  item: { alignItems: 'center', gap: 4, width: 52 },
  circle: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
});
