import React, { useEffect } from 'react';
import { StyleSheet, Text, View, ActivityIndicator, Platform, Image, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { PrinterConnectionStatus } from '../../hooks/usePrinterConnection';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const STATUS_UI: Record<
  PrinterConnectionStatus,
  { title: string; desc: string; color: string; glow: string; icon: IoniconName | null }
> = {
  checking: {
    title: 'Looking for printer',
    desc: 'Checking the USB port…',
    color: '#9CA3AF',
    glow: 'rgba(156, 163, 175, 0.25)',
    icon: null,
  },
  'not-connected': {
    title: 'Printer not connected',
    desc: 'Plug it in with a USB OTG cable',
    color: '#FF5A4F',
    glow: 'rgba(255, 90, 79, 0.22)',
    icon: 'unlink',
  },
  'needs-permission': {
    title: 'Printer found',
    desc: 'Allow access to finish connecting',
    color: '#FBBF24',
    glow: 'rgba(251, 191, 36, 0.25)',
    icon: 'key-outline',
  },
  ready: {
    title: 'Pantum P2500',
    desc: 'Connected over USB · Ready to print',
    color: '#34D399',
    glow: 'rgba(52, 211, 153, 0.25)',
    icon: 'checkmark',
  },
};

/** Cards placed right after the hero use this negative margin to overlap it. */
export const HERO_OVERLAP = -26;

/**
 * Dark header shared by every tab: the printer picture with a status-coloured
 * glow, plus the live connection status under it.
 */
export function PrinterHero({
  status,
  onPress,
  showGlow = false,
}: {
  status: PrinterConnectionStatus;
  onPress?: () => void;
  /** Status-coloured pulsing circle behind the printer (Printer tab only). */
  showGlow?: boolean;
}) {
  const ui = STATUS_UI[status];

  // Soft pulse behind the printer while it is not ready yet.
  const pulse = useSharedValue(0);
  useEffect(() => {
    if (!showGlow || status === 'ready') {
      cancelAnimation(pulse);
      pulse.value = withTiming(0, { duration: 300 });
    } else {
      pulse.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.ease) }), -1, true);
    }
  }, [status, pulse, showGlow]);
  // Ripple around the small "live" dot on the status badge.
  const ripple = useSharedValue(0);
  useEffect(() => {
    ripple.value = withRepeat(withTiming(1, { duration: 1600, easing: Easing.out(Easing.ease) }), -1, false);
  }, [ripple]);
  const rippleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + ripple.value * 1.6 }],
    opacity: 0.6 * (1 - ripple.value),
  }));

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + pulse.value * 0.12 }],
    opacity: 1 - pulse.value * 0.5,
  }));

  return (
    <View style={styles.hero}>
      <SafeAreaView edges={['top']} style={styles.heroSafeArea}>
        <TouchableOpacity activeOpacity={0.85} disabled={!onPress} onPress={onPress}>
          <View style={styles.stage}>
            {showGlow ? (
              <>
                <Animated.View style={[styles.glow, { backgroundColor: ui.glow }, pulseStyle]} />
                <View style={[styles.glowInner, { borderColor: ui.color }]} />
              </>
            ) : null}
            <Image
              source={require('../../../assets/images/pantum-p2500.png')}
              style={styles.printerImage}
              resizeMode="contain"
            />
          </View>

          <View style={styles.panel}>
            <View style={[styles.badge, { backgroundColor: ui.glow, borderColor: ui.color }]}>
              {ui.icon ? (
                <Ionicons name={ui.icon} size={18} color={ui.color} />
              ) : (
                <ActivityIndicator size="small" color={ui.color} />
              )}
              <View style={styles.liveDotWrap}>
                <Animated.View style={[styles.liveRipple, { backgroundColor: ui.color }, rippleStyle]} />
                <View style={[styles.liveDot, { backgroundColor: ui.color }]} />
              </View>
            </View>
            <View style={styles.panelText}>
              <Text style={styles.panelTitle} numberOfLines={1}>
                {ui.title}
              </Text>
              <Text style={styles.panelDesc} numberOfLines={1}>
                {ui.desc}
              </Text>
            </View>
            {onPress ? <Ionicons name="chevron-forward" size={18} color="#6B7080" /> : null}
          </View>
        </TouchableOpacity>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    marginTop: 6,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.09)',
  },
  badge: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveDotWrap: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 12,
    height: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveRipple: {
    position: 'absolute',
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  liveDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: '#12151B',
  },
  panelText: {
    flex: 1,
  },
  panelTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  panelDesc: {
    color: '#9CA3AF',
    fontSize: 13,
    marginTop: 2,
  },
  hero: {
    backgroundColor: '#12151B',
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
    paddingHorizontal: 20,
    paddingBottom: 44,
  },
  heroSafeArea: {
    paddingTop: Platform.OS === 'android' ? 12 : 4,
  },
  stage: {
    height: 190,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  glow: {
    position: 'absolute',
    width: 190,
    height: 190,
    borderRadius: 95,
  },
  glowInner: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    borderWidth: 1,
    opacity: 0.35,
    backgroundColor: 'rgba(255,255,255,0.03)',
  },
  printerImage: {
    width: 180,
    height: 120,
  },
});
