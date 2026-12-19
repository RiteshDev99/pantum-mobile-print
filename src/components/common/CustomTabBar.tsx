import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { AnimatedTabIcon } from './AnimatedTabIcon';

export interface CustomTabBarProps {
  state: {
    index: number;
    routes: {
      key: string;
      name: string;
      params?: object;
    }[];
  };
  descriptors?: Record<string, any>;
  navigation?: {
    emit?: (event: any) => any;
    navigate?: (name: string, params?: object) => void;
  };
  emitter?: {
    emit?: (options: any) => any;
  };
  navigateToTab?: (routeKey: string) => void;
  insets?: { top: number; bottom: number; left: number; right: number };
  /** Screens behind the bar, blurred for the glass look (Android needs this). */
  blurTarget?: React.RefObject<React.ComponentRef<typeof View> | null>;
}

const TAB_TITLES: Record<string, string> = {
  index: 'Home',
  printer: 'Printer',
  documents: 'Print',
  settings: 'Settings',
};

const BAR_HEIGHT = 68;
const ROW_PADDING = 6;
const PILL_W = 50;
const PILL_H = 32;
const ICON_H = 30;
const LABEL_GAP = 3;
const SLIDE_SPRING = { damping: 17, stiffness: 190, mass: 0.8 };

function floatingBottom(safeBottom: number) {
  return Math.max(safeBottom, 8) + 8;
}

/**
 * Space a screen must leave at its bottom so nothing hides behind the
 * floating tab bar.
 */
export function useTabBarSpace(): number {
  const insets = useSafeAreaInsets();
  return BAR_HEIGHT + floatingBottom(insets.bottom) + 12;
}

export function CustomTabBar({
  state,
  navigation,
  emitter,
  navigateToTab,
  insets: propInsets,
  blurTarget,
}: CustomTabBarProps) {
  const contextInsets = useSafeAreaInsets();
  const safeBottom = propInsets?.bottom ?? contextInsets.bottom;

  // One white pill that slides to the active tab, stretching a little on the way.
  const [rowWidth, setRowWidth] = useState(0);
  const tabCount = state.routes.length || 1;
  const tabWidth = rowWidth > 0 ? (rowWidth - ROW_PADDING * 2) / tabCount : 0;
  // Where the icons sit, measured, so the pill stays on them even with large system fonts.
  const [iconTop, setIconTop] = useState<number | null>(null);
  const position = useSharedValue(state.index);
  const stretch = useSharedValue(1);
  const firstIndex = useRef(true);
  useEffect(() => {
    // No slide or stretch when the bar first appears, only on real tab changes.
    if (firstIndex.current) {
      firstIndex.current = false;
      return;
    }
    position.value = withSpring(state.index, SLIDE_SPRING);
    stretch.value = withSequence(withTiming(1.18, { duration: 110 }), withSpring(1, { damping: 12, stiffness: 180 }));
  }, [state.index, position, stretch]);
  const pillStyle = useAnimatedStyle(() => ({
    width: PILL_W,
    top: (iconTop ?? 0) + (ICON_H - PILL_H) / 2,
    transform: [
      { translateX: ROW_PADDING + (tabWidth - PILL_W) / 2 + position.value * tabWidth },
      { scaleX: stretch.value },
    ],
  }));

  return (
    <View pointerEvents="box-none" style={[styles.floatWrap, { bottom: floatingBottom(safeBottom) }]}>
      <View style={styles.glass}>
        <BlurView
          style={StyleSheet.absoluteFill}
          blurTarget={blurTarget}
          blurMethod="dimezisBlurViewSdk31Plus"
          intensity={90}
          blurReductionFactor={3}
          tint="dark"
        />
        <View style={styles.glassTint} />
        <View style={styles.glassShine} />
        <View
          style={styles.tabsRow}
          accessibilityRole="tablist"
          onLayout={(e) => setRowWidth(e.nativeEvent.layout.width)}
        >
          {tabWidth > 0 && iconTop !== null ? <Animated.View style={[styles.pill, pillStyle]} /> : null}
          {state.routes.map((route, index) => {
            const isFocused = state.index === index;
            const title = TAB_TITLES[route.name] ?? route.name;

            const onPress = () => {
              let defaultPrevented = false;
              if (navigation?.emit) {
                const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                defaultPrevented = event?.defaultPrevented ?? false;
              } else if (emitter?.emit) {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                defaultPrevented = event?.defaultPrevented ?? false;
              }
              if (!isFocused && !defaultPrevented) {
                if (navigateToTab) {
                  navigateToTab(route.key);
                } else if (navigation?.navigate) {
                  navigation.navigate(route.name);
                }
              }
            };

            return (
              <TabButton
                key={route.key}
                routeName={route.name}
                title={title}
                focused={isFocused}
                onPress={onPress}
                onIconLayout={index === 0 ? setIconTop : undefined}
              />
            );
          })}
        </View>
      </View>
    </View>
  );
}

function TabButton({
  routeName,
  title,
  focused,
  onPress,
  onIconLayout,
}: {
  routeName: string;
  title: string;
  focused: boolean;
  onPress: () => void;
  /** Reports the icon's top edge inside the bar row. */
  onIconLayout?: (top: number) => void;
}) {
  const press = useSharedValue(1);

  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: press.value }] }));

  return (
    <Pressable
      onPress={onPress}
      onPressIn={() => {
        press.set(withTiming(0.86, { duration: 90 }));
      }}
      onPressOut={() => {
        press.set(withSpring(1, { damping: 8, stiffness: 260 }));
      }}
      style={styles.tab}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={title}
    >
      <Animated.View
        style={[styles.iconWrap, iconStyle]}
        onLayout={onIconLayout ? (e) => onIconLayout(e.nativeEvent.layout.y) : undefined}
      >
        <AnimatedTabIcon
          name={routeName}
          focused={focused}
          color={focused ? '#14161C' : '#B4B9C6'}
          cutout={focused ? '#FFFFFF' : '#262931'}
        />
      </Animated.View>
      <Text style={[styles.label, focused && styles.labelActive]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {title}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  floatWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    borderRadius: BAR_HEIGHT / 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
  },
  glass: {
    height: BAR_HEIGHT,
    borderRadius: BAR_HEIGHT / 2,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    backgroundColor: 'rgba(20, 22, 28, 0.25)',
  },
  glassTint: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(18, 21, 27, 0.68)',
  },
  glassShine: {
    position: 'absolute',
    top: 0,
    left: 24,
    right: 24,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.35)',
  },
  tabsRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: ROW_PADDING,
  },
  pill: {
    position: 'absolute',
    left: 0,
    width: PILL_W,
    height: PILL_H,
    borderRadius: PILL_H / 2,
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.18,
    shadowRadius: 6,
    elevation: 3,
  },
  tab: {
    flex: 1,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrap: {
    width: 48,
    height: ICON_H,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    marginTop: LABEL_GAP,
    fontSize: 11,
    fontWeight: '600',
    color: '#B4B9C6',
  },
  labelActive: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
});
