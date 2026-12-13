import { Platform } from 'react-native';
import { rangeKm } from '@/domain/fuel';
import { readLocalValue, writeLocal } from '@/lib/local';
import { inventoryOf, useBike } from '@/store/bike';
import { FuelWidget, type FuelSnapshot } from './FuelWidget';

export const WIDGET_NAME = 'Fuel';

export const cachedSnapshot = () => readLocalValue<FuelSnapshot>('widget');

/** Redraws every SplitRide widget on the home screen. */
export async function drawWidgets(s: FuelSnapshot | null) {
  if (Platform.OS !== 'android') return;
  const { requestWidgetUpdate } = await import('react-native-android-widget');
  await requestWidgetUpdate({
    widgetName: WIDGET_NAME,
    renderWidget: (info) => ({ light: <FuelWidget s={s} width={info.width} />, dark: <FuelWidget s={s} dark width={info.width} /> }),
  });
}

let started = false;
let last = '';
/** Keeps the widget in step with the app's own numbers while the app runs. */
export function setupWidget() {
  if (started || Platform.OS !== 'android') return;
  started = true;
  const sync = () => {
    const st = useBike.getState();
    if (st.mode !== 'live' || st.phase !== 'ready' || !st.groupId) return;
    const litres = inventoryOf(st).litres;
    const snap: FuelSnapshot = {
      groupId: st.groupId, bike: st.bike.name, litres: Math.round(litres * 1000) / 1000,
      km: Math.round(rangeKm(litres, st.settings.kmPerLitre) * 10) / 10, lowKm: st.settings.lowFuelKm,
      tank: st.settings.tankCapacityL, at: Date.now(),
    };
    const key = `${snap.groupId}|${snap.bike}|${snap.litres}|${snap.km}|${snap.lowKm}|${snap.tank}`;
    if (key === last) return;
    last = key;
    writeLocal('widget', snap);
    drawWidgets(snap).catch(() => undefined);
  };
  sync();
  useBike.subscribe(sync);
}
