import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

const REACH = 9; // how far each plug moves towards the other

/**
 * Phone and printer with a cable that keeps trying to join but can't:
 * shown on the Print tab while no printer is plugged in.
 */
export function DisconnectedArt() {
  const plug = useSharedValue(0);
  const pulse = useSharedValue(0);
  const led = useSharedValue(1);
  const float = useSharedValue(0);

  useEffect(() => {
    plug.value = withRepeat(
      withSequence(
        withTiming(1, { duration: 900, easing: Easing.inOut(Easing.cubic) }),
        withDelay(250, withTiming(0, { duration: 700, easing: Easing.inOut(Easing.cubic) })),
        withDelay(350, withTiming(0, { duration: 0 }))
      ),
      -1
    );
    pulse.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1, false);
    led.value = withRepeat(withTiming(0.2, { duration: 550 }), -1, true);
    float.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => {
      cancelAnimation(plug);
      cancelAnimation(pulse);
      cancelAnimation(led);
      cancelAnimation(float);
    };
  }, [plug, pulse, led, float]);

  const leftPlugStyle = useAnimatedStyle(() => ({ transform: [{ translateX: plug.value * REACH }] }));
  const rightPlugStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -plug.value * REACH }] }));
  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.5 + pulse.value * 1.3 }],
    opacity: 0.55 * (1 - pulse.value),
  }));
  const ledStyle = useAnimatedStyle(() => ({ opacity: led.value }));
  const floatStyle = useAnimatedStyle(() => ({ transform: [{ translateY: -3 + float.value * 6 }] }));

  return (
    <Animated.View style={[styles.scene, floatStyle]}>
      {/* Phone */}
      <View style={styles.phone}>
        <View style={styles.phoneNotch} />
        <View style={styles.phoneScreen}>
          <View style={styles.phoneLine} />
          <View style={[styles.phoneLine, styles.phoneLineShort]} />
        </View>
      </View>

      {/* Cable from the phone */}
      <View style={styles.cableSide}>
        <View style={styles.cable} />
        <Animated.View style={[styles.plug, styles.plugLeft, leftPlugStyle]}>
          <View style={styles.plugPins} />
        </Animated.View>
      </View>

      {/* The gap that won't close */}
      <View style={styles.gap}>
        <Animated.View style={[styles.pulse, pulseStyle]} />
        <View style={styles.gapDot} />
      </View>

      {/* Cable from the printer */}
      <View style={styles.cableSide}>
        <Animated.View style={[styles.plug, styles.plugRight, rightPlugStyle]} />
        <View style={styles.cable} />
      </View>

      {/* Printer */}
      <View style={styles.printer}>
        <View style={styles.printerPaper} />
        <View style={styles.printerLid} />
        <View style={styles.printerBody}>
          <Animated.View style={[styles.printerLed, ledStyle]} />
          <View style={styles.printerSlot} />
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  scene: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 110,
  },
  phone: {
    width: 46,
    height: 82,
    borderRadius: 11,
    backgroundColor: '#14161C',
    alignItems: 'center',
    paddingTop: 5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 6,
  },
  phoneNotch: {
    width: 12,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#3A3F4A',
  },
  phoneScreen: {
    marginTop: 5,
    width: 36,
    height: 60,
    borderRadius: 6,
    backgroundColor: '#2A2F3A',
    paddingHorizontal: 6,
    paddingTop: 10,
    gap: 5,
  },
  phoneLine: {
    height: 3,
    borderRadius: 2,
    backgroundColor: '#4B5160',
  },
  phoneLineShort: {
    width: '60%',
  },
  cableSide: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cable: {
    width: 22,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#14161C',
  },
  plug: {
    width: 16,
    height: 12,
    borderRadius: 3,
    backgroundColor: '#14161C',
    justifyContent: 'center',
  },
  plugLeft: {
    alignItems: 'flex-end',
  },
  plugRight: {
    width: 14,
  },
  plugPins: {
    width: 6,
    height: 6,
    marginRight: -6,
    borderTopRightRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: '#9CA3AF',
  },
  gap: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulse: {
    position: 'absolute',
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: '#E53935',
  },
  gapDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: '#E53935',
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  printer: {
    alignItems: 'center',
  },
  printerPaper: {
    width: 50,
    height: 16,
    marginBottom: -6,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderBottomWidth: 0,
    borderColor: '#DADDE3',
  },
  printerLid: {
    width: 76,
    height: 12,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    backgroundColor: '#1E222B',
  },
  printerBody: {
    width: 90,
    height: 40,
    borderRadius: 9,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
    backgroundColor: '#F5F6F8',
    borderWidth: 1,
    borderColor: '#E1E4E9',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.15,
    shadowRadius: 10,
    elevation: 5,
  },
  printerLed: {
    position: 'absolute',
    top: 6,
    right: 9,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E53935',
  },
  printerSlot: {
    position: 'absolute',
    bottom: 7,
    width: 62,
    height: 9,
    borderRadius: 4,
    backgroundColor: '#1E222B',
  },
});
