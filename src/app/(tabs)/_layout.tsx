import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Tabs } from 'expo-router';
import { BlurTargetView } from 'expo-blur';
import { useSharedFiles } from '../../hooks/useSharedFiles';
import { CustomTabBar } from '../../components/common/CustomTabBar';

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * Hands the tab bar props up to the layout instead of drawing the bar inside
 * the navigator. The bar is drawn outside the screens so it can blur them
 * (Android blurs only what sits inside a BlurTargetView).
 */
function TabBarBridge({ props, onProps }: { props: TabBarProps; onProps: (p: TabBarProps) => void }) {
  useEffect(() => {
    onProps(props);
  }, [props, onProps]);
  return null;
}

export default function TabLayout() {
  const blurTarget = useRef<React.ComponentRef<typeof View>>(null);
  useSharedFiles();
  const [barProps, setBarProps] = useState<TabBarProps | null>(null);
  const handleProps = useRef((p: TabBarProps) => {
    // Only store new props when the navigation state really changed, to avoid a render loop.
    setBarProps((prev) => (prev && prev.state === p.state ? prev : p));
  }).current;

  return (
    <View style={styles.root}>
      <BlurTargetView ref={blurTarget} style={styles.root}>
        <Tabs
          tabBar={(props) => <TabBarBridge props={props} onProps={handleProps} />}
          screenOptions={{
            headerShown: false,
          }}
        >
          <Tabs.Screen name="index" options={{ title: 'Home' }} />
          <Tabs.Screen name="printer" options={{ title: 'Printer' }} />
          <Tabs.Screen name="documents" options={{ title: 'Print' }} />
          <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
        </Tabs>
      </BlurTargetView>
      {barProps ? <CustomTabBar {...barProps} blurTarget={blurTarget} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
});
