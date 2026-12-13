/**
 * SplitRide's privacy policy. The in-app screen and the web page for Google
 * Play (store/privacy-policy.html, built by store/build-pages.mjs) both use
 * this text, so they never disagree.
 */
/** Who made SplitRide, shown in Settings, this policy and the web pages. */
export const MAKER = 'Uday Chhirolya';
export const POLICY_UPDATED = '2 December 2026';

export type PolicySection = { title: string; body: string[] };

export const POLICY_INTRO =
  'SplitRide measures your bike rides and petrol, for one rider or for two people sharing a bike, and splits the cost fairly when it is shared. This policy explains what the app collects, why, who can see it and how to delete it. SplitRide has no ads and no third-party analytics or marketing trackers, and never sells data.';

export const POLICY: PolicySection[] = [
  {
    title: 'What SplitRide collects',
    body: [
      'Your name, as you type it when you start. There is no email, phone number or password: the app signs you in with an anonymous account tied to this phone.',
      'An optional profile photo, if you add one.',
      'Location (precise, including in the background) to measure rides. With automatic detection on, the phone checks its speed on the device to notice when the bike starts moving. Location points are sent to the server only during a ride: the route, distance and times of that ride. Nothing is sent while you walk, sit or travel by other means.',
      'Where the bike was parked: the last point of a ride, or a spot you mark by hand, with an optional note.',
      'What you enter: petrol refills and their prices, who paid, payments between riders, other bike costs, odometer readings, place names (like “Flat”) and bike documents.',
      'Photos of petrol bills and documents, only when you attach them. Reading the amount from a bill photo happens on your phone.',
      'A notification token, so the server can send alerts such as a low-fuel warning or a ride waiting for your approval.',
      'How long the app is open: the start time and length of each visit, with the app version and phone type (Android). No screens, taps or location are part of this.',
    ],
  },
  {
    title: 'Why',
    body: [
      'Only to run the app: measuring rides, working out each rider’s share of the petrol, showing where the bike is parked and sending the alerts you turned on.',
      'App usage time and totals (how many people use SplitRide, how much storage it takes) help the developer keep the service running, fix problems and decide what to improve. Data is not used for advertising, profiling or anything else.',
    ],
  },
  {
    title: 'Who can see it',
    body: [
      'If you ride alone, no other rider sees your data. If you share the bike, your partner (the one other rider on it) sees the bike’s rides and routes, refills, payments, costs, parking spot, places and shared documents, plus your name and photo. Documents you mark private are hidden from your partner.',
      'No other rider. Server rules check that a person is a rider of that bike before showing anything.',
      'The developer of SplitRide can see the data stored on the server, including rides and routes, through a private admin page, for support, fixing problems, preventing misuse and running the service. Every time a rider’s details or a ride route is opened there, it is recorded. The developer does not share it with anyone.',
    ],
  },
  {
    title: 'Services SplitRide uses',
    body: [
      'Supabase stores the data and photos and handles sign-in. Data is sent over encrypted connections (HTTPS).',
      'Firebase Cloud Messaging (Google) delivers notifications.',
      'OpenStreetMap servers supply the map pictures. They receive the map area being shown and your IP address, as with any website.',
      'Your phone’s built-in geocoder turns the parking spot into a street name.',
      'Google Maps opens only when you tap Directions or Nearest pump. What happens there follows Google’s own privacy policy.',
    ],
  },
  {
    title: 'On your phone only',
    body: [
      'Settings such as the fingerprint lock, dark mode and ride detection, and a ride in progress (so it survives a restart), stay on the phone.',
    ],
  },
  {
    title: 'How long data is kept, and deleting it',
    body: [
      'Data is kept while you use the app. To delete your account, open Settings → Privacy and account → Delete account.',
      'If you ride the bike alone, the account and the bike are deleted with all their rides, refills, payments, photos and documents.',
      'If you share the bike, your name, photo, private documents, notification tokens, app usage time and sign-in are deleted. The rides and petrol you shared stay with your partner, labelled “Former rider”, because their petrol split depends on them. Your partner can delete those by deleting their own account.',
      'Uninstalling the app without deleting the account signs you out but leaves the data on the server.',
    ],
  },
  {
    title: 'Children',
    body: ['SplitRide is for adults who ride a bike or scooter. It is not meant for children under 13.'],
  },
  {
    title: 'Changes and contact',
    body: [
      `If this policy changes, the new version appears here and in the app, with a new date. SplitRide is designed and built by ${MAKER}. Questions or deletion requests: write to the developer at the email shown on SplitRide’s Google Play page.`,
    ],
  },
];
