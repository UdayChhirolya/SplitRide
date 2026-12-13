import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { api } from '@/lib/api';
import { writeLocal } from '@/lib/local';
import { supabase } from '@/lib/supabase';
import { FuelWidget, type FuelSnapshot } from './FuelWidget';
import { cachedSnapshot } from './update';

/**
 * Runs when Android adds, resizes or refreshes the widget (about every 30
 * minutes), even with the app closed. Draws the last saved numbers at once,
 * then asks the server for fresh ones if the phone is signed in and online.
 */
export async function widgetTaskHandler({ widgetAction, widgetInfo, renderWidget }: WidgetTaskHandlerProps) {
  if (widgetAction === 'WIDGET_DELETED' || widgetAction === 'WIDGET_CLICK') return;
  const draw = (s: FuelSnapshot | null) =>
    renderWidget({ light: <FuelWidget s={s} width={widgetInfo.width} />, dark: <FuelWidget s={s} dark width={widgetInfo.width} /> });

  const cached = cachedSnapshot();
  draw(cached);
  if (!cached?.groupId || !supabase) return;
  try {
    const { data } = await supabase.auth.getSession();
    if (!data.session) return;
    const f = await Promise.race([
      api.fuelStatus(cached.groupId),
      new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), 8000)),
    ]);
    const fresh: FuelSnapshot = {
      ...cached, bike: f.bike, litres: Number(f.litres), km: Number(f.km), lowKm: Number(f.low_km), tank: Number(f.tank), at: Date.now(),
    };
    writeLocal('widget', fresh);
    draw(fresh);
  } catch {
    // Offline or signed out: the saved numbers stay on screen.
  }
}
