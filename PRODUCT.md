# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users
Flatmates who share a motorcycle in pairs (currently 6 flatmates, 3 bikes, 2 riders per bike). They are students or early-career people riding short trips: flat to college, interviews, errands. The bike's speedometer and odometer are broken. Each person opens the app to see how far they rode, how much fuel is left in the shared tank, and who owes whom for petrol.

## Product Purpose
End arguments over who used more petrol. SplitRide records each rider's distance by phone GPS (automatically by default, manually as an option), deducts estimated fuel from one shared tank, warns before the bike runs dry, and splits petrol cost fairly by what each person paid and what each person actually used. Success: both riders trust the numbers and never argue about petrol again.

## Positioning
Built for one bike, two riders and one shared tank. A fuel log or mileage tracker records a single owner. SplitRide splits one tank between two people, including rides they take together.

## Operating Context
- Rides start and stop on their own: recording begins once speed stays above about 15 km/h, so walking does not count. Each ride is confirmed afterwards (bike / not bike / together).
- "Together" rides go into a shared section and are split 50/50.
- The low-fuel warning range is set by the user to roughly the distance to the nearest petrol pump (about 6–7 km).
- Petrol history records when, how much and who paid.
- Checked quickly on a phone, often outdoors and often one-handed.

## Capabilities and Constraints
- Android only. React Native + Expo (development build), Supabase backend.
- Free services only: no paid APIs. OpenStreetMap instead of Google Maps billing.
- Currency INR (₹), kilometres, litres. Fuel values are estimates, because the bike has no fuel sensor.
- All in-app text is in English. The developer conversation is in Hinglish.
- Multiple independent bike groups, each with two members who join by invite code.

## Brand Commitments
Name: SplitRide. The user asked for a premium, Apple-inspired, minimal feel: no purple/blue gradients, no neon, no glassmorphism everywhere, no rainbow charts. Suggested palette: off-white #F7F7F5, charcoal #171918, grey #8B9189, sage #687B65 (a suggestion, not locked). The user rejected the first visual pass as plain/empty, not premium, and weak in layout and sizing.

## Evidence on Hand
No real ride or fuel data yet. Design previews use sample data clearly labelled as such. Do not invent testimonials or usage numbers.

## Product Principles
1. Numbers both riders can trust beat clever visuals. Always label estimates honestly.
2. The answer comes first: range left, my km, their km, who owes whom.
3. Zero effort while riding. Automatic by default, with confirmation after the ride.
4. Fair by construction: every rupee is reproducible from stored transactions.
5. Free to run, forever.
