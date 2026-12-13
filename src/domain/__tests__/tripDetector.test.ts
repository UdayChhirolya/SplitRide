import { DEFAULT_DETECTOR, initialDetector, step, type DetectorState, type Sample } from '../tripDetector';

const run = (speeds: number[], everyMs = 5000) => {
  let st: DetectorState = initialDetector();
  speeds.forEach((v, i) => { st = step(st, { lat: 28.6 + i * 1e-4, lng: 77.2, t: i * everyMs, speedKmh: v } as Sample); });
  return st;
};

describe('trip detector', () => {
  test('walking never starts a ride', () => {
    expect(run(Array(200).fill(5)).phase).toBe('idle');
  });

  test('a short burst of speed (a few seconds in an auto) does not start a ride', () => {
    expect(run([0, 20, 22, 4, 0, 0]).phase).toBe('idle');
  });

  test('a jog (10 km/h) never starts a ride', () => {
    expect(run(Array(120).fill(10), 1000).phase).toBe('idle');
  });

  test('about 7 seconds above 12 km/h starts a ride', () => {
    expect(run([0, 13, 14, 15, 16, 16, 17], 1000).phase).toBe('idle'); // 5 s so far
    expect(run([0, 13, 14, 15, 16, 16, 17, 18, 18], 1000).phase).toBe('riding');
  });

  test('one GPS jump spread over a long gap does not start a ride', () => {
    expect(run([0, 40, 40], 8000).phase).toBe('idle');
  });

  test('sustained riding speed starts a ride and keeps the early points', () => {
    const st = run([3, 18, 20, 25, 30, 28, 26, 30]);
    expect(st.phase).toBe('riding');
    if (st.phase === 'riding') {
      expect(st.startedAt).toBe(5000);
      expect(st.points[0].t).toBe(5000);
    }
  });

  test('a red light does not end the ride, a long stop does', () => {
    const riding = [20, 25, 30, 30, 30, 30, 30];
    const redLight = Array(12).fill(0); // 60 s
    expect(run([...riding, ...redLight, 30]).phase).toBe('riding');
    const parked = Array(Math.ceil(DEFAULT_DETECTOR.stopHoldMs / 5000) + 1).fill(0);
    const st = run([...riding, ...parked]);
    expect(st.phase).toBe('ended');
  });
});

describe('pull-away before the start speed', () => {
  const at = (t: number, kmh: number, lat = 28.6 + t * 1e-7) => ({ lat, lng: 77.2, t, speedKmh: kmh });
  test('slow fixes just before the ride are part of it', () => {
    let st = initialDetector();
    for (const [t, v] of [[0, 0], [1000, 6], [2000, 9], [3000, 11]] as const) st = step(st, at(t, v));
    for (let t = 4000; t <= 12_000; t += 1000) st = step(st, at(t, 20));
    expect(st.phase).toBe('riding');
    if (st.phase !== 'riding') return;
    expect(st.startedAt).toBe(1000);
    expect(st.points[0].t).toBe(1000);
  });
  test('standing still clears them', () => {
    let st = initialDetector();
    for (const [t, v] of [[0, 8], [1000, 8], [2000, 0]] as const) st = step(st, at(t, v));
    for (let t = 3000; t <= 11_000; t += 1000) st = step(st, at(t, 20));
    expect(st.phase === 'riding' && st.startedAt).toBe(3000);
  });
  test('only the last 20 seconds of slow movement count', () => {
    let st = initialDetector();
    for (let t = 0; t < 60_000; t += 1000) st = step(st, at(t, 6)); // walking the bike for a minute
    for (let t = 60_000; t <= 68_000; t += 1000) st = step(st, at(t, 20));
    expect(st.phase === 'riding' && st.startedAt).toBe(40_000);
  });
});

describe('stop-and-go traffic', () => {
  test('a ride that never holds 12 km/h for 7 s in a row still starts', () => {
    // 2 s fixes: bursts to 15-25 km/h, dips to 6-9 km/h between them
    const jam = [6, 15, 9, 18, 7, 22, 8, 16, 6, 25, 9, 14, 7, 20, 8, 18, 9, 24, 6, 17, 8, 21, 7, 19, 9, 23, 8, 16];
    expect(run(jam.slice(0, 6), 2000).phase).toBe('idle');
    expect(run([...jam, ...jam], 2000).phase).toBe('riding');
  });

  test('a brisk walk or a jog never adds up to a ride', () => {
    expect(run(Array(60).fill(9), 2000).phase).toBe('idle');
    expect(run(Array(60).fill(0).map((_, i) => (i % 10 === 0 ? 13 : 8)), 2000).phase).toBe('idle');
  });

  test('the walk to the bike is not part of the ride', () => {
    const walk = Array(10).fill(6); // 20 s at walking pace
    const jam = [15, 9, 18, 7, 22, 8, 16, 6, 25, 9, 14, 7, 20, 8, 18, 9, 24, 6, 17, 8, 21, 7, 19, 9, 23, 8, 16, 12, 15, 9, 18, 7, 22, 8, 16];
    const st = run([...walk, ...jam], 2000);
    expect(st.phase).toBe('riding');
    if (st.phase === 'riding') expect(st.startedAt).toBe(walk.length * 2000);
  });
});
