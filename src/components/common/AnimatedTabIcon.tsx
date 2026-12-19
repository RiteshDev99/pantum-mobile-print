import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

interface IconProps {
  focused: boolean;
  /** Line / fill colour. */
  color: string;
  /** Colour of holes cut into filled shapes (door, slot...): the background behind the icon. */
  cutout: string;
}

/**
 * Tab bar icons drawn from plain views so each one can act out what its tab does
 * when it is picked: the house builds itself, the printer feeds a sheet,
 * the page writes its lines and the gear turns.
 */
export function AnimatedTabIcon({ name, ...props }: IconProps & { name: string }) {
  switch (name) {
    case 'index':
      return <HomeIcon {...props} />;
    case 'printer':
      return <PrinterIcon {...props} />;
    case 'documents':
      return <DocumentIcon {...props} />;
    case 'settings':
      return <GearIcon {...props} />;
    default:
      return <Ionicons name={props.focused ? 'ellipse' : 'ellipse-outline'} size={20} color={props.color} />;
  }
}

/* ---------- Home: roof drops on, door opens ---------- */

function HomeIcon({ focused, color, cutout }: IconProps) {
  const roof = useSharedValue(1);
  const door = useSharedValue(focused ? 1 : 0);

  useEffect(() => {
    if (focused) {
      roof.value = 0;
      roof.value = withSpring(1, { damping: 9, stiffness: 200 });
      door.value = withDelay(180, withSpring(1, { damping: 12, stiffness: 180 }));
    } else {
      door.value = withTiming(0, { duration: 150 });
    }
  }, [focused, roof, door]);

  const roofStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: (1 - roof.value) * -9 }],
    opacity: 0.3 + roof.value * 0.7,
  }));
  const doorStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: 0.35 + door.value * 0.65 }] }));

  return (
    <View style={styles.box}>
      <Animated.View style={[styles.roof, { borderBottomColor: color }, roofStyle]} />
      <View style={[styles.house, { backgroundColor: color }]}>
        <Animated.View style={[styles.door, { backgroundColor: cutout }, doorStyle]} />
      </View>
    </View>
  );
}

/* ---------- Printer: a sheet comes out of the slot ---------- */

function PrinterIcon({ focused, color, cutout }: IconProps) {
  const feed = useSharedValue(focused ? 1 : 0);
  const led = useSharedValue(focused ? 1 : 0);

  useEffect(() => {
    if (focused) {
      feed.value = 0;
      feed.value = withDelay(80, withTiming(1, { duration: 750, easing: Easing.out(Easing.cubic) }));
      led.value = withSequence(
        withRepeat(withSequence(withTiming(1, { duration: 120 }), withTiming(0.2, { duration: 120 })), 3),
        withTiming(1, { duration: 120 }),
      );
    } else {
      feed.value = withTiming(0, { duration: 180 });
      led.value = withTiming(0, { duration: 150 });
    }
  }, [focused, feed, led]);

  const paperStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -8 + feed.value * 8 }] }));
  const ledStyle = useAnimatedStyle(() => ({ opacity: led.value }));

  return (
    <View style={styles.box}>
      <View style={[styles.printerTray, { borderColor: color }]} />
      <View style={[styles.printerBody, { backgroundColor: color }]}>
        <Animated.View style={[styles.printerLed, ledStyle]} />
        <View style={[styles.printerSlot, { backgroundColor: cutout }]} />
      </View>
      <View style={styles.printerOutClip}>
        <Animated.View style={[styles.printerPaper, { borderColor: color, backgroundColor: cutout }, paperStyle]}>
          <View style={[styles.printerPaperLine, { backgroundColor: color }]} />
        </Animated.View>
      </View>
    </View>
  );
}

/* ---------- Print: the page writes its lines ---------- */

function DocumentIcon({ focused, color, cutout }: IconProps) {
  const l1 = useSharedValue(1);
  const l2 = useSharedValue(1);
  const l3 = useSharedValue(1);
  const fold = useSharedValue(0);

  useEffect(() => {
    if (focused) {
      const write = (delay: number) =>
        withSequence(
          withTiming(0, { duration: 0 }),
          withDelay(delay, withTiming(1, { duration: 260, easing: Easing.out(Easing.quad) })),
        );
      l1.value = write(60);
      l2.value = write(260);
      l3.value = write(460);
      fold.value = withSequence(withTiming(1, { duration: 160 }), withSpring(0, { damping: 8, stiffness: 200 }));
    }
  }, [focused, l1, l2, l3, fold]);

  const s1 = useAnimatedStyle(() => ({ transform: [{ scaleX: l1.value }] }));
  const s2 = useAnimatedStyle(() => ({ transform: [{ scaleX: l2.value }] }));
  const s3 = useAnimatedStyle(() => ({ transform: [{ scaleX: l3.value }] }));
  const foldStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${fold.value * -25}deg` }] }));

  return (
    <View style={styles.box}>
      <Animated.View
        style={[styles.page, { borderColor: color, backgroundColor: focused ? cutout : 'transparent' }, foldStyle]}
      >
        <Animated.View style={[styles.pageLine, styles.pageLineShort, { backgroundColor: color }, s1]} />
        <Animated.View style={[styles.pageLine, { backgroundColor: color }, s2]} />
        <Animated.View style={[styles.pageLine, { backgroundColor: color }, s3]} />
      </Animated.View>
    </View>
  );
}

/* ---------- Settings: the gear turns ---------- */

function GearIcon({ focused, color }: IconProps) {
  const turn = useSharedValue(0);

  useEffect(() => {
    if (focused) {
      turn.value = withSpring(turn.value + 1, { damping: 11, stiffness: 90 });
    }
  }, [focused, turn]);

  const gearStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 180}deg` }] }));

  return (
    <View style={styles.box}>
      <Animated.View style={gearStyle}>
        <Ionicons name={focused ? 'settings' : 'settings-outline'} size={22} color={color} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: 28,
    height: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Home
  roof: {
    width: 0,
    height: 0,
    borderLeftWidth: 11,
    borderRightWidth: 11,
    borderBottomWidth: 9,
    borderLeftColor: 'transparent',
    borderRightColor: 'transparent',
  },
  house: {
    width: 16,
    height: 11,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  door: {
    width: 5,
    height: 7,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    transformOrigin: 'bottom',
  },
  // Printer
  printerTray: {
    width: 12,
    height: 5,
    marginBottom: -1,
    borderWidth: 1.8,
    borderBottomWidth: 0,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },
  printerBody: {
    width: 22,
    height: 11,
    borderRadius: 3,
    alignItems: 'center',
  },
  printerLed: {
    position: 'absolute',
    top: 2,
    right: 3,
    width: 3,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#22C55E',
  },
  printerSlot: {
    position: 'absolute',
    bottom: 2,
    width: 14,
    height: 2,
    borderRadius: 1,
  },
  printerOutClip: {
    marginTop: -2,
    width: 14,
    height: 8,
    overflow: 'hidden',
    alignItems: 'center',
  },
  printerPaper: {
    width: 11,
    height: 8,
    borderWidth: 1.6,
    borderTopWidth: 0,
    borderBottomLeftRadius: 1.5,
    borderBottomRightRadius: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  printerPaperLine: {
    width: 5,
    height: 1.5,
    borderRadius: 1,
  },
  // Document
  page: {
    width: 17,
    height: 22,
    borderWidth: 2,
    borderRadius: 4,
    borderTopRightRadius: 7,
    paddingHorizontal: 2.5,
    paddingTop: 4,
    gap: 2.5,
    transformOrigin: 'bottom',
  },
  pageLine: {
    height: 2,
    borderRadius: 1,
    transformOrigin: 'left',
  },
  pageLineShort: {
    width: '60%',
  },
});
