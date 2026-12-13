import { TabList, Tabs, TabTrigger } from 'expo-router/ui';
import { TAB_ROUTES, TabPager } from '@/ui/TabPager';

/** Four swipeable tabs with a floating glass bar (see TabPager). */
export default function TabLayout() {
  return (
    <Tabs style={{ flex: 1 }}>
      <TabPager />
      <TabList style={{ display: 'none' }}>
        {TAB_ROUTES.map((r) => <TabTrigger key={r.name} name={r.name} href={r.href} />)}
      </TabList>
    </Tabs>
  );
}
