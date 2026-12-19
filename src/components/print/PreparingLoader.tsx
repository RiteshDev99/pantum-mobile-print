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

const PAPER_H = 78;
const IN_PAPER_H = 36;

/**
 * Shown in the middle of the screen while a picked file is turned into pages:
 * a little printer pulling a sheet in at the back and feeding it out the front.
 * The title is kept for screen readers only.
 */
export function PreparingLoader({ title }: { title?: string; hint?: string }) {
  const feed = useSharedValue(0); // 0 = inside the printer, 1 = fully out, >1 = dropping away
  const led = useSharedValue(1);

  useEffect(() => {
    feed.value = withRepeat(
      withSequence(
        withTiming(0, { duration: 0 }),
        withTiming(1, { duration: 1600, easing: Easing.inOut(Easing.cubic) }),
        withDelay(300, withTiming(1.25, { duration: 320, easing: Easing.in(Easing.quad) }))
      ),
      -1
    );
    led.value = withRepeat(withTiming(0.2, { duration: 450 }), -1, true);
    return () => {
      cancelAnimation(feed);
      cancelAnimation(led);
    };
  }, [feed, led]);

  // The back sheet sinks into the printer while the front one comes out.
  const inPaperStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: Math.min(feed.value, 1) * (IN_PAPER_H - 8) }],
  }));
  const paperStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -PAPER_H + Math.min(feed.value, 1) * PAPER_H + Math.max(0, feed.value - 1) * 40 }],
    opacity: feed.value > 1 ? 1 - (feed.value - 1) * 4 : 1,
  }));
  const ledStyle = useAnimatedStyle(() => ({ opacity: led.value }));

  return (
    <View style={styles.wrap} accessible accessibilityRole="progressbar" accessibilityLabel={title}>
      {/* Sheet going in at the back */}
      <View style={styles.inClip}>
        <Animated.View style={[styles.inPaper, inPaperStyle]}>
          <View style={styles.inPaperLine} />
        </Animated.View>
      </View>

      {/* Lid */}
      <View style={styles.lid}>
        <View style={styles.lidGroove} />
      </View>

      {/* Body with control panel and the front slot */}
      <View style={styles.body}>
        <View style={styles.panel}>
          <View style={styles.panelScreen} />
          <Animated.View style={[styles.led, ledStyle]} />
          <View style={styles.button} />
        </View>
        <View style={styles.bezel}>
          <View style={styles.slot} />
        </View>
      </View>

      {/* Sheet coming out of the front slot */}
      <View style={styles.outClip}>
        <Animated.View style={[styles.paper, paperStyle]}>
          <View style={[styles.line, styles.lineShort]} />
          <View style={styles.line} />
          <View style={styles.line} />
          <View style={[styles.line, styles.lineMid]} />
          <View style={styles.line} />
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    // Keep the printer body (not the whole drawing) at the centre of the screen.
    transform: [{ translateY: 20 }],
  },
  inClip: {
    width: 100,
    height: IN_PAPER_H,
    overflow: 'hidden',
    alignItems: 'center',
    marginBottom: -2,
  },
  inPaper: {
    width: 92,
    height: IN_PAPER_H + 10,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderBottomWidth: 0,
    borderColor: '#DADDE3',
    alignItems: 'center',
    paddingTop: 9,
  },
  inPaperLine: {
    width: 52,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E3E5EA',
  },
  lid: {
    width: 156,
    height: 20,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    backgroundColor: '#1E222B',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
  lidGroove: {
    width: 104,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#0E1014',
  },
  body: {
    width: 180,
    height: 66,
    borderRadius: 14,
    borderTopLeftRadius: 8,
    borderTopRightRadius: 8,
    backgroundColor: '#F5F6F8',
    borderWidth: 1,
    borderColor: '#E1E4E9',
    alignItems: 'center',
    zIndex: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.22,
    shadowRadius: 12,
    elevation: 8,
  },
  panel: {
    position: 'absolute',
    top: 9,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  panelScreen: {
    width: 20,
    height: 8,
    borderRadius: 2,
    backgroundColor: '#2A2F3A',
  },
  led: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: '#22C55E',
  },
  button: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#C9CDD5',
  },
  bezel: {
    position: 'absolute',
    bottom: 9,
    width: 140,
    height: 24,
    borderRadius: 8,
    backgroundColor: '#1E222B',
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 6,
  },
  slot: {
    width: 116,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#050608',
  },
  outClip: {
    marginTop: -23,
    width: 110,
    height: PAPER_H + 22,
    overflow: 'hidden',
    alignItems: 'center',
    zIndex: 4,
  },
  paper: {
    width: 92,
    height: PAPER_H,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderTopWidth: 0,
    borderColor: '#DADDE3',
    paddingHorizontal: 12,
    paddingTop: 20,
    gap: 6,
  },
  line: {
    height: 4,
    borderRadius: 2,
    backgroundColor: '#D5D8DE',
  },
  lineShort: {
    width: '55%',
    backgroundColor: '#9CA3AF',
  },
  lineMid: {
    width: '75%',
  },
});
