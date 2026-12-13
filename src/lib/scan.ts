/**
 * Reads the amount and litres from a photo of the pump's meter or the bill.
 * Text recognition runs on the phone (Google ML Kit through Play services):
 * the photo is not sent anywhere to be read, and no key is needed.
 */
import { extractTextFromImage, isSupported } from 'expo-text-extractor';
import { readFuel, type FuelReading } from '@/domain/scan';
import { pickPhoto, type PickedFile } from '@/lib/files';

export const canScan = isSupported;

export type Scan = { reading: FuelReading | null; photo: PickedFile };

export async function scanFuel(from: 'camera' | 'library', knownPrice?: number, sample?: boolean): Promise<Scan | null> {
  const photo = await pickPhoto(from);
  if (!photo) return null;
  if (!isSupported) {
    // The design preview has no text recognition: show what a good read looks like.
    return { photo, reading: sample ? { amount: 300, litres: 3.15, price: 95.24, sure: true } : null };
  }
  const texts = await extractTextFromImage(photo.uri);
  return { photo, reading: readFuel(texts, knownPrice) };
}
