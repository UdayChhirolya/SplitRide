import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

type Native = {
  installed(): { instagram: boolean; whatsapp: boolean };
  toInstagramStory(fileUri: string, appId: string | null): Promise<boolean>;
  toWhatsApp(fileUri: string, caption: string | null): Promise<boolean>;
  saveToGallery(fileUri: string, name: string): Promise<boolean>;
};

/** Android only. Null on web and in Expo Go, where callers fall back to the share sheet. */
export const StoryShare: Native | null = Platform.OS === 'android' ? requireOptionalNativeModule<Native>('StoryShare') : null;
