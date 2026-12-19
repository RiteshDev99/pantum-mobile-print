import React from 'react';
import { StyleSheet, View, ViewStyle } from 'react-native';

export type AppIconName =
  | 'home'
  | 'printer'
  | 'usb'
  | 'wifi'
  | 'document'
  | 'photo'
  | 'scan'
  | 'camera'
  | 'settings'
  | 'more'
  | 'layers'
  | 'droplet'
  | 'chart';

interface AppIconProps {
  name: AppIconName;
  size?: number;
  color?: string;
  style?: ViewStyle;
}

export function AppIcon({
  name,
  size = 20,
  color = '#14161C',
  style,
}: AppIconProps) {
  const containerStyle = { width: size, height: size };

  switch (name) {
    case 'home':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* Roof */}
          <View
            style={{
              width: size * 0.72,
              height: size * 0.4,
              borderTopWidth: 2,
              borderLeftWidth: 2,
              borderColor: color,
              transform: [{ rotate: '45deg' }],
              marginTop: size * 0.08,
            }}
          />
          {/* Base */}
          <View
            style={{
              width: size * 0.54,
              height: size * 0.44,
              borderWidth: 2,
              borderTopWidth: 0,
              borderColor: color,
              borderBottomLeftRadius: 2,
              borderBottomRightRadius: 2,
              marginTop: -size * 0.12,
              alignItems: 'center',
              justifyContent: 'flex-end',
            }}
          >
            {/* Door */}
            <View
              style={{
                width: size * 0.2,
                height: size * 0.22,
                backgroundColor: color,
                borderTopLeftRadius: 1,
                borderTopRightRadius: 1,
              }}
            />
          </View>
        </View>
      );

    case 'printer':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* Top Paper Ingest */}
          <View
            style={{
              width: size * 0.56,
              height: size * 0.26,
              borderWidth: 1.8,
              borderBottomWidth: 0,
              borderColor: color,
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
              backgroundColor: 'transparent',
            }}
          />
          {/* Main Chassis */}
          <View
            style={{
              width: size * 0.88,
              height: size * 0.42,
              borderWidth: 1.8,
              borderColor: color,
              borderRadius: 4,
              backgroundColor: 'transparent',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: 3,
              paddingVertical: 2,
            }}
          >
            {/* Paper Output Slot */}
            <View
              style={{
                width: size * 0.6,
                height: 2,
                backgroundColor: color,
                marginTop: 2,
              }}
            />
            {/* Output Paper Sheet */}
            <View
              style={{
                width: size * 0.52,
                height: size * 0.2,
                borderWidth: 1.5,
                borderColor: color,
                borderBottomLeftRadius: 2,
                borderBottomRightRadius: 2,
                backgroundColor: 'transparent',
                marginBottom: -size * 0.1,
              }}
            />
          </View>
        </View>
      );

    case 'usb':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* Universal USB Trident Symbol */}
          {/* Central Stem */}
          <View
            style={{
              position: 'absolute',
              width: 1.8,
              height: size * 0.65,
              backgroundColor: color,
              bottom: size * 0.15,
            }}
          />
          {/* Bottom Circle */}
          <View
            style={{
              position: 'absolute',
              bottom: size * 0.1,
              width: size * 0.22,
              height: size * 0.22,
              borderRadius: (size * 0.22) / 2,
              backgroundColor: color,
            }}
          />
          {/* Top Arrowhead */}
          <View
            style={{
              position: 'absolute',
              top: size * 0.12,
              width: 0,
              height: 0,
              borderLeftWidth: size * 0.16,
              borderRightWidth: size * 0.16,
              borderBottomWidth: size * 0.22,
              borderLeftColor: 'transparent',
              borderRightColor: 'transparent',
              borderBottomColor: color,
            }}
          />
          {/* Left Branch (Square) */}
          <View
            style={{
              position: 'absolute',
              top: size * 0.36,
              left: size * 0.12,
              width: size * 0.28,
              height: size * 0.22,
              borderTopWidth: 1.8,
              borderRightWidth: 1.8,
              borderTopRightRadius: 2,
              borderColor: color,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.32,
              left: size * 0.08,
              width: size * 0.18,
              height: size * 0.18,
              backgroundColor: color,
            }}
          />
          {/* Right Branch (Circle) */}
          <View
            style={{
              position: 'absolute',
              top: size * 0.44,
              right: size * 0.12,
              width: size * 0.28,
              height: size * 0.2,
              borderTopWidth: 1.8,
              borderLeftWidth: 1.8,
              borderTopLeftRadius: 2,
              borderColor: color,
            }}
          />
          <View
            style={{
              position: 'absolute',
              top: size * 0.4,
              right: size * 0.08,
              width: size * 0.18,
              height: size * 0.18,
              borderRadius: (size * 0.18) / 2,
              backgroundColor: color,
            }}
          />
        </View>
      );

    case 'wifi':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* Wi-Fi Waves */}
          {/* Outer Wave */}
          <View
            style={{
              position: 'absolute',
              top: size * 0.18,
              width: size * 0.88,
              height: size * 0.44,
              borderTopLeftRadius: size * 0.44,
              borderTopRightRadius: size * 0.44,
              borderWidth: 2,
              borderBottomWidth: 0,
              borderColor: color,
            }}
          />
          {/* Middle Wave */}
          <View
            style={{
              position: 'absolute',
              top: size * 0.4,
              width: size * 0.54,
              height: size * 0.27,
              borderTopLeftRadius: size * 0.27,
              borderTopRightRadius: size * 0.27,
              borderWidth: 1.8,
              borderBottomWidth: 0,
              borderColor: color,
            }}
          />
          {/* Center Dot */}
          <View
            style={{
              position: 'absolute',
              bottom: size * 0.14,
              width: size * 0.2,
              height: size * 0.2,
              borderRadius: (size * 0.2) / 2,
              backgroundColor: color,
            }}
          />
        </View>
      );

    case 'document':
      return (
        <View style={[styles.center, containerStyle, style]}>
          <View
            style={{
              width: size * 0.7,
              height: size * 0.88,
              borderWidth: 1.8,
              borderColor: color,
              borderRadius: 3,
              paddingHorizontal: size * 0.1,
              paddingVertical: size * 0.08,
              justifyContent: 'space-evenly',
              alignItems: 'flex-start',
            }}
          >
            {/* Header notch line */}
            <View
              style={{
                width: '60%',
                height: 1.8,
                backgroundColor: color,
                borderRadius: 1,
              }}
            />
            {/* Text Line 1 */}
            <View
              style={{
                width: '85%',
                height: 1.8,
                backgroundColor: color,
                borderRadius: 1,
              }}
            />
            {/* Text Line 2 */}
            <View
              style={{
                width: '70%',
                height: 1.8,
                backgroundColor: color,
                borderRadius: 1,
              }}
            />
          </View>
        </View>
      );

    case 'photo':
      return (
        <View style={[styles.center, containerStyle, style]}>
          <View
            style={{
              width: size * 0.84,
              height: size * 0.7,
              borderWidth: 1.8,
              borderColor: color,
              borderRadius: 4,
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            {/* Sun circle */}
            <View
              style={{
                position: 'absolute',
                top: size * 0.1,
                right: size * 0.12,
                width: size * 0.18,
                height: size * 0.18,
                borderRadius: (size * 0.18) / 2,
                backgroundColor: color,
              }}
            />
            {/* Mountains */}
            <View
              style={{
                position: 'absolute',
                bottom: -size * 0.1,
                left: size * 0.04,
                width: size * 0.4,
                height: size * 0.4,
                borderTopWidth: 2,
                borderLeftWidth: 2,
                borderColor: color,
                transform: [{ rotate: '45deg' }],
              }}
            />
            <View
              style={{
                position: 'absolute',
                bottom: -size * 0.15,
                right: size * 0.08,
                width: size * 0.32,
                height: size * 0.32,
                borderTopWidth: 2,
                borderLeftWidth: 2,
                borderColor: color,
                transform: [{ rotate: '45deg' }],
              }}
            />
          </View>
        </View>
      );

    case 'scan':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* Top-Left Bracket */}
          <View
            style={[
              styles.bracket,
              {
                top: 1,
                left: 1,
                borderTopWidth: 2,
                borderLeftWidth: 2,
                borderColor: color,
                width: size * 0.28,
                height: size * 0.28,
              },
            ]}
          />
          {/* Top-Right Bracket */}
          <View
            style={[
              styles.bracket,
              {
                top: 1,
                right: 1,
                borderTopWidth: 2,
                borderRightWidth: 2,
                borderColor: color,
                width: size * 0.28,
                height: size * 0.28,
              },
            ]}
          />
          {/* Bottom-Left Bracket */}
          <View
            style={[
              styles.bracket,
              {
                bottom: 1,
                left: 1,
                borderBottomWidth: 2,
                borderLeftWidth: 2,
                borderColor: color,
                width: size * 0.28,
                height: size * 0.28,
              },
            ]}
          />
          {/* Bottom-Right Bracket */}
          <View
            style={[
              styles.bracket,
              {
                bottom: 1,
                right: 1,
                borderBottomWidth: 2,
                borderRightWidth: 2,
                borderColor: color,
                width: size * 0.28,
                height: size * 0.28,
              },
            ]}
          />
          {/* Center Scan Beam */}
          <View
            style={{
              width: size * 0.64,
              height: 2,
              backgroundColor: color,
              borderRadius: 1,
            }}
          />
        </View>
      );

    case 'camera':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* Top Flash Ridge */}
          <View
            style={{
              width: size * 0.32,
              height: size * 0.1,
              backgroundColor: color,
              borderTopLeftRadius: 2,
              borderTopRightRadius: 2,
            }}
          />
          {/* Camera Body */}
          <View
            style={{
              width: size * 0.88,
              height: size * 0.6,
              borderWidth: 1.8,
              borderColor: color,
              borderRadius: 4,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Lens Ring */}
            <View
              style={{
                width: size * 0.32,
                height: size * 0.32,
                borderRadius: (size * 0.32) / 2,
                borderWidth: 1.8,
                borderColor: color,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {/* Lens Center */}
              <View
                style={{
                  width: size * 0.12,
                  height: size * 0.12,
                  borderRadius: (size * 0.12) / 2,
                  backgroundColor: color,
                }}
              />
            </View>
          </View>
        </View>
      );

    case 'settings':
      return (
        <View style={[styles.center, containerStyle, style]}>
          {/* 6 Gear Teeth */}
          {/* Tooth Pair 1 (Vertical 0 deg) */}
          <View
            style={{
              position: 'absolute',
              width: size * 0.2,
              height: size * 0.95,
              backgroundColor: color,
              borderRadius: 2,
            }}
          />
          {/* Tooth Pair 2 (60 deg) */}
          <View
            style={{
              position: 'absolute',
              width: size * 0.2,
              height: size * 0.95,
              backgroundColor: color,
              borderRadius: 2,
              transform: [{ rotate: '60deg' }],
            }}
          />
          {/* Tooth Pair 3 (120 deg) */}
          <View
            style={{
              position: 'absolute',
              width: size * 0.2,
              height: size * 0.95,
              backgroundColor: color,
              borderRadius: 2,
              transform: [{ rotate: '120deg' }],
            }}
          />
          {/* Outer Hub Ring */}
          <View
            style={{
              position: 'absolute',
              width: size * 0.68,
              height: size * 0.68,
              borderRadius: (size * 0.68) / 2,
              backgroundColor: color,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            {/* Center Hollow Hole */}
            <View
              style={{
                width: size * 0.32,
                height: size * 0.32,
                borderRadius: (size * 0.32) / 2,
                backgroundColor: '#262933',
              }}
            />
          </View>
        </View>
      );

    case 'more':
      return (
        <View style={[styles.center, containerStyle, style]}>
          <View
            style={{
              width: size * 0.76,
              height: size * 0.76,
              flexWrap: 'wrap',
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignContent: 'space-between',
            }}
          >
            <View style={[styles.gridDot, { backgroundColor: color }]} />
            <View style={[styles.gridDot, { backgroundColor: color }]} />
            <View style={[styles.gridDot, { backgroundColor: color }]} />
            <View style={[styles.gridDot, { backgroundColor: color }]} />
          </View>
        </View>
      );

    case 'layers':
      return (
        <View style={[styles.center, containerStyle, style]}>
          <View
            style={{
              width: size * 0.6,
              height: size * 0.6,
              borderWidth: 1.8,
              borderColor: color,
              borderRadius: 2,
              transform: [{ rotate: '45deg' }],
            }}
          />
        </View>
      );

    case 'droplet':
      return (
        <View style={[styles.center, containerStyle, style]}>
          <View
            style={{
              width: size * 0.5,
              height: size * 0.5,
              borderWidth: 1.8,
              borderColor: color,
              borderTopLeftRadius: 0,
              borderTopRightRadius: size * 0.25,
              borderBottomLeftRadius: size * 0.25,
              borderBottomRightRadius: size * 0.25,
              transform: [{ rotate: '-45deg' }],
              marginTop: size * 0.1,
            }}
          />
        </View>
      );

    case 'chart':
      return (
        <View style={[styles.center, containerStyle, style]}>
          <View
            style={{
              width: size * 0.72,
              height: size * 0.6,
              flexDirection: 'row',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
            }}
          >
            <View style={{ width: 3, height: '40%', backgroundColor: color, borderRadius: 1 }} />
            <View style={{ width: 3, height: '70%', backgroundColor: color, borderRadius: 1 }} />
            <View style={{ width: 3, height: '100%', backgroundColor: color, borderRadius: 1 }} />
          </View>
        </View>
      );

    default:
      return <View style={[styles.center, containerStyle, style]} />;
  }
}

const styles = StyleSheet.create({
  center: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bracket: {
    position: 'absolute',
  },
  gridDot: {
    width: '42%',
    height: '42%',
    borderRadius: 2.5,
  },
});
