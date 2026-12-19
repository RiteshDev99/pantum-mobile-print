import React, { useEffect } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Animated, { FadeOutUp, SlideInUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';

export type ToastKind = 'success' | 'warning' | 'error';

const KIND_UI: Record<
  ToastKind,
  { icon: React.ComponentProps<typeof Ionicons>['name']; color: string; tint: string }
> = {
  success: { icon: 'checkmark', color: '#34D399', tint: 'rgba(52, 211, 153, 0.16)' },
  warning: { icon: 'pause', color: '#FBBF24', tint: 'rgba(251, 191, 36, 0.16)' },
  error: { icon: 'alert', color: '#FF5A4F', tint: 'rgba(255, 90, 79, 0.16)' },
};

/**
 * Floating message at the top of the screen, so a print result is seen
 * without scrolling. Success hides by itself; problems stay until closed.
 */
export function ResultToast({
  kind,
  title,
  message,
  onClose,
  autoHideMs,
}: {
  kind: ToastKind;
  title: string;
  message: string;
  onClose: () => void;
  autoHideMs?: number;
}) {
  const insets = useSafeAreaInsets();
  const ui = KIND_UI[kind];

  useEffect(() => {
    if (!autoHideMs) return;
    const id = setTimeout(onClose, autoHideMs);
    return () => clearTimeout(id);
  }, [autoHideMs, onClose]);

  return (
    <Animated.View
      entering={SlideInUp.springify().damping(18)}
      exiting={FadeOutUp.duration(220)}
      style={[styles.wrap, { top: insets.top + 10 }]}
    >
      <TouchableOpacity activeOpacity={0.95} onPress={onClose} style={styles.toast}>
        <View style={[styles.iconRing, { backgroundColor: ui.tint }]}>
          <View style={[styles.iconDot, { backgroundColor: ui.color }]}>
            <Ionicons name={ui.icon} size={18} color="#12151B" />
          </View>
        </View>
        <View style={styles.textCol}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.message} numberOfLines={4}>
            {message}
          </Text>
        </View>
        <View style={styles.close}>
          <Ionicons name="close" size={16} color="#9CA3AF" />
        </View>
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 50,
    elevation: 50,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    paddingLeft: 12,
    paddingRight: 10,
    borderRadius: 20,
    backgroundColor: '#1A1D24',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 12,
  },
  iconRing: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconDot: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textCol: {
    flex: 1,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  message: {
    color: '#B4B9C6',
    fontSize: 13,
    marginTop: 2,
    lineHeight: 18,
  },
  close: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
