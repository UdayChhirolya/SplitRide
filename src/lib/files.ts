/**
 * Photos and files: petrol bills and bike documents.
 *
 * Files go to a private storage bucket under the bike's folder; the server
 * checks every path (see can_use_file in migration 6). Anyone outside the
 * bike gets nothing, and a rider's private files (driving licence) are
 * readable only by that rider. Downloaded documents are kept on the phone so
 * they open without internet, for example at a police check.
 */
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { ApiError } from './api';
import { supabase } from './supabase';

export const BUCKET = 'splitride';
export type PickedFile = { uri: string; type: 'image/jpeg' | 'image/png' | 'application/pdf'; name?: string };
const isWeb = Platform.OS === 'web';
/** Files picked in the design preview are never uploaded; their local uri is the "path". */
export const isLocalPath = (p: string) => /^(file|blob|data|content|https?):/.test(p);

/** Camera or gallery photo, shrunk to a readable ~1600 px JPEG (a bill is ~250 KB, not 4 MB). */
export async function pickPhoto(from: 'camera' | 'library'): Promise<PickedFile | null> {
  if (from === 'camera' && !isWeb) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new ApiError('NO_CAMERA', 'Allow camera access in Settings to take a photo.');
  }
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 1, allowsEditing: false };
  const res = from === 'camera' && !isWeb ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  if (isWeb) return { uri: a.uri, type: 'image/jpeg' };
  const ctx = ImageManipulator.manipulate(a.uri);
  if ((a.width ?? 0) > 1600) ctx.resize({ width: 1600 });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ compress: 0.72, format: SaveFormat.JPEG });
  return { uri: out.uri, type: 'image/jpeg' };
}

/** A square profile photo from the gallery, cropped by the rider, ~512 px. */
export async function pickAvatar(): Promise<PickedFile | null> {
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [1, 1] });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  if (isWeb) return { uri: a.uri, type: 'image/jpeg' };
  const ctx = ImageManipulator.manipulate(a.uri);
  ctx.resize({ width: 512 });
  const img = await ctx.renderAsync();
  const out = await img.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  return { uri: out.uri, type: 'image/jpeg' };
}

/** A PDF or image from the phone's files (documents). */
export async function pickDocumentFile(): Promise<PickedFile | null> {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const type = a.mimeType === 'application/pdf' || a.name?.toLowerCase().endsWith('.pdf') ? 'application/pdf'
    : a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
  if ((a.size ?? 0) > 6 * 1024 * 1024) throw new ApiError('BAD_FILE', 'That file is larger than 6 MB.');
  return { uri: a.uri, type, name: a.name };
}

const ext = (type: PickedFile['type']) => (type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : 'jpg');
const rand = () => Math.random().toString(36).slice(2, 10);

/** Storage path for a new file. Paths are never reused, so an attached bill is never overwritten. */
export function newPath(groupId: string, folder: 'bills' | 'docs' | 'avatars' | { privateFor: string }, type: PickedFile['type'], base?: string) {
  const dir = typeof folder === 'string' ? folder : `private/${folder.privateFor}`;
  return `${groupId}/${dir}/${base ? `${base}-` : ''}${Date.now().toString(36)}${rand()}.${ext(type)}`;
}

export async function uploadFile(path: string, file: PickedFile) {
  if (!supabase) return;
  const bytes = isWeb ? await (await fetch(file.uri)).arrayBuffer() : await new File(file.uri).bytes();
  const { error } = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: file.type, upsert: false });
  if (error) throw new ApiError('BAD_FILE', 'Could not upload the file. Check your internet and try again.');
}

/** A short-lived link to view a stored file. */
export async function fileUrl(path: string): Promise<string> {
  if (isLocalPath(path) || !supabase) return path;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 600);
  if (error || !data) throw new ApiError('BAD_FILE', 'Could not open the file. Check your internet.');
  return data.signedUrl;
}

const cacheDir = () => new Directory(Paths.document, 'splitride-files');
const cacheFile = (path: string) => new File(cacheDir(), path.replace(/[^\w.-]/g, '_'));

/** On the phone: the saved copy, downloading it the first time. On web: a signed link. */
export async function localCopy(path: string): Promise<string> {
  if (isLocalPath(path) || isWeb) return fileUrl(path);
  const f = cacheFile(path);
  if (f.exists) return f.uri;
  const dir = cacheDir();
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  const saved = await File.downloadFileAsync(await fileUrl(path), f);
  return saved.uri;
}

export const isCached = (path: string) => !isWeb && !isLocalPath(path) && cacheFile(path).exists;

/** Downloads every document in the background so they open offline later. */
export async function cacheAll(paths: string[]) {
  if (isWeb) return;
  for (const p of paths) { if (!isCached(p)) await localCopy(p).catch(() => undefined); }
}

/** Opens a PDF in the phone's viewer (or the share sheet). Images are shown in the app instead. */
export async function openPdf(path: string, title: string) {
  const uri = await localCopy(path);
  if (isWeb) { window.open(uri, '_blank'); return; }
  const f = new File(uri);
  if (await f.canPreview().catch(() => false)) { await f.preview({ title }); return; }
  await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: title });
}

/** Writes text to a file and opens the share sheet (CSV export). Web downloads it. */
export async function shareText(name: string, text: string, mimeType = 'text/csv') {
  if (isWeb) {
    const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return;
  }
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  f.create();
  f.write(text);
  await Sharing.shareAsync(f.uri, { mimeType, dialogTitle: name, UTI: 'public.comma-separated-values-text' });
}
