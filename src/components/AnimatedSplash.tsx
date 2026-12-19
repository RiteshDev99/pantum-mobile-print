import React, { useEffect, useState } from 'react';
import { StyleSheet, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

/** Size of the splash artwork the layers were cut from. */
const ART_W = 852;
const ART_H = 1846;

/** Where each layer sits on the artwork, in artwork pixels. */
const BOX = {
  mark: { x: 240, y: 535, w: 375, h: 215 },
  word: { x: 105, y: 790, w: 645, h: 95 },
  tagline: { x: 185, y: 910, w: 485, h: 60 },
  loader: { x: 290, y: 1019, w: 275, h: 6 },
};

/** How long the splash stays before it fades away. */
const SHOW_MS = 2800;

/**
 * Animated launch screen. The artwork is drawn like `cover` would draw it and
 * the logo, wordmark, tagline and loader are animated on top of it.
 */
export function AnimatedSplash({ onDone }: { onDone: () => void }) {
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  const bg = useSharedValue(0);
  const mark = useSharedValue(0);
  const word = useSharedValue(0);
  const tagline = useSharedValue(0);
  const loaderIn = useSharedValue(0);
  const loaderRun = useSharedValue(0);
  const screen = useSharedValue(1);

  useEffect(() => {
    if (!size) return;
    bg.value = withTiming(1, { duration: 1200, easing: Easing.out(Easing.cubic) });
    mark.value = withDelay(250, withSpring(1, { damping: 11, stiffness: 120 }));
    word.value = withDelay(650, withTiming(1, { duration: 650, easing: Easing.out(Easing.cubic) }));
    tagline.value = withDelay(1000, withTiming(1, { duration: 600 }));
    loaderIn.value = withDelay(1200, withTiming(1, { duration: 400 }));
    loaderRun.value = withDelay(
      1200,
      withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.ease) }), -1, false),
    );
    screen.value = withDelay(
      SHOW_MS,
      withTiming(0, { duration: 450 }, (finished) => {
        if (finished) scheduleOnRN(onDone);
      }),
    );
  }, [size, bg, mark, word, tagline, loaderIn, loaderRun, screen, onDone]);

  // Artwork scale and offset, like resizeMode "cover".
  const scale = size ? Math.max(size.width / ART_W, size.height / ART_H) : 0;
  const offsetX = size ? (size.width - ART_W * scale) / 2 : 0;
  const offsetY = size ? (size.height - ART_H * scale) / 2 : 0;
  const place = (b: { x: number; y: number; w: number; h: number }) => ({
    left: offsetX + b.x * scale,
    top: offsetY + b.y * scale,
    width: b.w * scale,
    height: b.h * scale,
  });
  const loaderBox = place(BOX.loader);
  const runnerWidth = loaderBox.width * 0.38;

  const screenStyle = useAnimatedStyle(() => ({ opacity: screen.value }));
  const bgStyle = useAnimatedStyle(() => ({
    opacity: bg.value,
    transform: [{ scale: 1.08 - bg.value * 0.08 }],
  }));
  const markStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, mark.value * 1.5),
    transform: [{ translateY: (1 - mark.value) * -40 }, { scale: 0.85 + mark.value * 0.15 }],
  }));
  const wordStyle = useAnimatedStyle(() => ({
    opacity: word.value,
    transform: [{ translateY: (1 - word.value) * 18 }],
  }));
  const taglineStyle = useAnimatedStyle(() => ({ opacity: tagline.value }));
  const loaderStyle = useAnimatedStyle(() => ({ opacity: loaderIn.value }));
  const runnerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -runnerWidth + loaderRun.value * (loaderBox.width + runnerWidth) }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (!size) setSize({ width, height });
  };

  return (
    <Animated.View style={[styles.root, screenStyle]} onLayout={onLayout} pointerEvents="none">
      {size ? (
        <>
          <Animated.Image
            source={require('../../assets/images/splash/background.jpg')}
            style={[styles.abs, place({ x: 0, y: 0, w: ART_W, h: ART_H }), bgStyle]}
          />
          <Animated.Image
            source={require('../../assets/images/splash/logo-mark.png')}
            style={[styles.abs, place(BOX.mark), markStyle]}
          />
          <Animated.Image
            source={require('../../assets/images/splash/logo-word.png')}
            style={[styles.abs, place(BOX.word), wordStyle]}
          />
          <Animated.Image
            source={require('../../assets/images/splash/tagline.png')}
            style={[styles.abs, place(BOX.tagline), taglineStyle]}
          />
          <Animated.View style={[styles.abs, styles.loaderTrack, loaderBox, loaderStyle]}>
            <Animated.View style={[styles.loaderRunner, { width: runnerWidth }, runnerStyle]} />
          </Animated.View>
        </>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000000',
    overflow: 'hidden',
    zIndex: 1000,
    elevation: 1000,
  },
  abs: {
    position: 'absolute',
  },
  loaderTrack: {
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    overflow: 'hidden',
  },
  loaderRunner: {
    height: '100%',
    borderRadius: 3,
    backgroundColor: '#FFFFFF',
  },
});

