<div align="center">

<img src="store/icon-512.png" width="96" alt="SplitRide logo">

# SplitRide

**Split the fuel, not the friendship.**
One bike, two riders, one shared fuel tank.

![React Native](https://img.shields.io/badge/React%20Native-Expo%20SDK%2058-000?logo=expo) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) ![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?logo=supabase&logoColor=white) ![Android](https://img.shields.io/badge/Android-3DDC84?logo=android&logoColor=white) ![OpenStreetMap](https://img.shields.io/badge/OpenStreetMap-7EBC6F?logo=openstreetmap&logoColor=white)

[**Open the live page →**](https://udaychhirolya.github.io/SplitRide/)

Designed and built by **[Uday Chhirolya](https://github.com/UdayChhirolya)**

</div>

---

## Demo

<a href="docs/media/splitride-demo.mp4"><img src="docs/media/splitride-demo-cover.jpg" width="270" alt="SplitRide demo video: tap to play"></a>

[▶ Watch the demo (1 min)](docs/media/splitride-demo.mp4)

## The problem

Flatmates who share one motorcycle argue about petrol all the time: who rode more, who paid last, how much is left in the tank. The bike's own meter often doesn't help.

SplitRide ends that argument. It records each rider's distance with the phone's GPS, keeps an estimate of the fuel left in the shared tank, warns before the bike runs dry, and splits the petrol cost by what each person paid and what each person actually used.

## Screenshots

<p>
<img src="docs/media/screenshots/01-home.png" width="200" alt="Home">
<img src="docs/media/screenshots/02-live.png" width="200" alt="Live ride">
<img src="docs/media/screenshots/05-money.png" width="200" alt="Money">
<img src="docs/media/screenshots/06-fuel.png" width="200" alt="Fuel">
</p>
<p>
<img src="docs/media/screenshots/03-ride.png" width="200" alt="Ride details">
<img src="docs/media/screenshots/04-story.png" width="200" alt="Ride story">
<img src="docs/media/screenshots/07-live-share.png" width="200" alt="Auto live share">
</p>

## Features

| Area | What it does |
|---|---|
| Automatic rides | A ride starts by itself once the speed stays above about 15 km/h, so walking doesn't count. After each ride the rider confirms it: bike, not the bike, or together. Rides can also be started by hand. |
| Shared tank | An estimate of the fuel left, the range in km, mileage, and a low-fuel warning set to the distance of the nearest petrol pump. Works on both phones. |
| Fair split | Every refill and every ride goes into one ledger. "Together" rides are split 50/50. Who owes whom, paid vs used for each rider, mark as paid, remind on WhatsApp. |
| Auto live share | One permanent link per person. Every ride you start shows on it live on a map, and nothing shows between rides. Works in any browser, no app needed. |
| Bike tools | Parking spot saved when a ride ends, the bike's papers offline, eChallan check, odometer check that catches missed rides, bike care and problem notes, other shared expenses. |
| Extras | Named places (Flat, College) label rides on their own, ride story images to share, monthly report and CSV export, home-screen fuel widget, app lock. |

## Tech stack

- **App:** React Native with Expo (SDK 58), TypeScript, Expo Router, Zustand
- **Location:** expo-location with a background task and an Android foreground service, GPS filtering and Haversine distance
- **Backend:** Supabase (Postgres, row level security on every table, RPCs for anything that touches money, an Edge Function for push)
- **Maps:** OpenStreetMap and Leaflet (free, no billing)
- **Live share page:** a small static site in `share/`
- **Tests:** Jest unit tests for the fuel ledger, GPS filter, trip detector and reports

## Fuel accounting model (`src/domain/fuel.ts`)

An append-only ledger of `purchase` and `consumption` events, replayed in time order.

- Purchase: `litres += q`, `value += amount`.
- Consumption: `litres = distance / kmPerLitre` (mileage **snapshotted on the ride**), costed at the
  tank's current weighted-average price and charged to the rider.
- Remaining range = `litres × current mileage`.
- Changing mileage never rewrites old rides. `recalculateConsumption` is the explicit correction.
- Settlement: `balance = paid − used`. The two balances add up to the value of fuel left in the tank.
  To be even, each person owns half of that fuel, so the person ahead is owed half the gap.

## Project structure

```
src/app/        screens (Expo Router)
src/domain/     pure logic: fuel ledger, geo, trip detector, reports (unit-tested)
src/store/      Zustand stores
src/lib/        Supabase client, API calls, local storage
src/tracking/   background GPS
src/notify/     low-fuel alerts and reminders
src/widget/     Android home-screen widget
src/ui/         design-system components
modules/        small native module for sharing ride stories
share/          live ride web page
supabase/       SQL migrations, policies, RPCs, push function
```

## Run it

```bash
npm install
cp .env.example .env      # add your own Supabase URL and publishable key
npm test                  # unit tests
npm run typecheck
npx expo run:android      # needs a development build, it won't run in Expo Go
```

## Security

- No secret keys are in this repository. The app only uses the Supabase *publishable* key, which is meant to be public.
- Every table has row level security, and money changes go through server-side functions that check the rider belongs to that bike's group.
- Server secrets (push credentials, service key) live only in Supabase's secret settings.

## Status

Project page: https://udaychhirolya.github.io/SplitRide/

Android app, version 1.21.0, in Google Play closed testing.

## Author

**Uday Chhirolya**, B.Tech Computer Science, GL Bajaj Institute of Technology & Management, Greater Noida
GitHub: [@UdayChhirolya](https://github.com/UdayChhirolya)

© 2026 Uday Chhirolya. All rights reserved. The code is shared here to show the work; please ask before reusing it.
