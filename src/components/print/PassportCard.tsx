import React from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

export type PassportSizeKey = '35x45' | '51x51';

export const PASSPORT_SIZES: Record<PassportSizeKey, { w: number; h: number; label: string; hint: string }> = {
  '35x45': { w: 35, h: 45, label: '35 × 45 mm', hint: 'India passport, forms, ID' },
  '51x51': { w: 51, h: 51, label: '2 × 2 inch', hint: '51 × 51 mm, some visas' },
};

/** Passport layout: photo size, how many on the sheet, and re-cropping. */
export function PassportCard({
  sizeKey,
  onSizeChange,
  count,
  maxCount,
  onCountChange,
  onAdjust,
  busy,
  disabled,
}: {
  sizeKey: PassportSizeKey;
  onSizeChange: (key: PassportSizeKey) => void;
  count: number;
  maxCount: number;
  onCountChange: (count: number) => void;
  onAdjust: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  const off = disabled || busy;
  const canLess = !off && count > 1;
  const canMore = !off && count < maxCount;

  return (
    <View style={styles.card}>
      <Text style={styles.label}>Photo size</Text>
      <View style={styles.sizeRow}>
        {(Object.keys(PASSPORT_SIZES) as PassportSizeKey[]).map((key) => {
          const active = key === sizeKey;
          const info = PASSPORT_SIZES[key];
          return (
            <TouchableOpacity
              key={key}
              style={[styles.sizeTile, active && styles.sizeTileActive]}
              onPress={() => onSizeChange(key)}
              disabled={off || active}
              activeOpacity={0.85}
            >
              <View style={[styles.frame, { aspectRatio: info.w / info.h }, active && styles.frameActive]} />
              <Text style={[styles.sizeTitle, active && styles.textWhite]}>{info.label}</Text>
              <Text style={[styles.sizeHint, active && styles.textMuted]}>{info.hint}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <View style={styles.divider} />

      <View style={styles.row}>
        <View style={styles.rowIcon}>
          <Ionicons name="grid-outline" size={18} color="#14161C" />
        </View>
        <View style={styles.flex1}>
          <Text style={styles.rowTitle}>Photos on the sheet</Text>
          <Text style={styles.rowDesc}>Up to {maxCount} fit on one A4</Text>
        </View>
        {busy ? <ActivityIndicator size="small" color="#14161C" style={styles.busy} /> : null}
        <View style={styles.stepper}>
          <TouchableOpacity
            style={[styles.stepButton, !canLess && styles.stepButtonOff]}
            onPress={() => onCountChange(count - 1)}
            disabled={!canLess}
            accessibilityLabel="Fewer photos"
          >
            <Ionicons name="remove" size={16} color={canLess ? '#14161C' : '#C4C8D0'} />
          </TouchableOpacity>
          <Text style={styles.stepValue}>{count}</Text>
          <TouchableOpacity
            style={[styles.stepButton, !canMore && styles.stepButtonOff]}
            onPress={() => onCountChange(count + 1)}
            disabled={!canMore}
            accessibilityLabel="More photos"
          >
            <Ionicons name="add" size={16} color={canMore ? '#14161C' : '#C4C8D0'} />
          </TouchableOpacity>
        </View>
      </View>
      <View style={styles.quickCounts}>
        {[4, 8, 12, maxCount].filter((n, i, a) => n <= maxCount && a.indexOf(n) === i).map((n) => (
          <TouchableOpacity
            key={n}
            style={[styles.chip, n === count && styles.chipActive]}
            onPress={() => onCountChange(n)}
            disabled={off || n === count}
          >
            <Text style={[styles.chipText, n === count && styles.textWhite]}>{n === maxCount ? `Full sheet (${n})` : n}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <View style={styles.divider} />

      <TouchableOpacity style={styles.adjust} onPress={onAdjust} disabled={off} activeOpacity={0.8}>
        <Ionicons name="crop-outline" size={18} color="#14161C" />
        <Text style={styles.adjustText}>Adjust photo</Text>
        <Text style={styles.adjustHint}>Re-crop the face</Text>
        <Ionicons name="chevron-forward" size={16} color="#9CA3AF" />
      </TouchableOpacity>

      <View style={styles.note}>
        <Ionicons name="information-circle-outline" size={15} color="#6B7280" />
        <Text style={styles.noteText}>
          Prints in black and white on plain paper, at the exact size. Cut along the thin lines.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    marginHorizontal: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#EEF0F4',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  flex1: { flex: 1 },
  label: { fontSize: 13, fontWeight: '700', color: '#14161C', marginBottom: 10 },
  sizeRow: { flexDirection: 'row', gap: 10 },
  sizeTile: {
    flex: 1,
    borderRadius: 16,
    padding: 12,
    backgroundColor: '#F3F4F6',
    borderWidth: 1.5,
    borderColor: '#F3F4F6',
  },
  sizeTileActive: { backgroundColor: '#14161C', borderColor: '#14161C' },
  frame: {
    height: 40,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#9CA3AF',
    backgroundColor: '#FFFFFF',
    marginBottom: 10,
  },
  frameActive: { borderColor: '#FFFFFF', backgroundColor: '#2A2E37' },
  sizeTitle: { fontSize: 14, fontWeight: '800', color: '#14161C' },
  sizeHint: { fontSize: 11, color: '#6B7280', marginTop: 2 },
  textWhite: { color: '#FFFFFF' },
  textMuted: { color: '#B4B9C6' },
  divider: { height: 1, backgroundColor: '#F0F1F5', marginVertical: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: { fontSize: 15, fontWeight: '700', color: '#14161C' },
  rowDesc: { fontSize: 12, color: '#6B7280', marginTop: 2 },
  busy: { marginRight: 4 },
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F3F4F6', borderRadius: 12, padding: 3 },
  stepButton: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonOff: { backgroundColor: 'transparent' },
  stepValue: { minWidth: 28, textAlign: 'center', fontSize: 15, fontWeight: '800', color: '#14161C' },
  quickCounts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 10, backgroundColor: '#F3F4F6' },
  chipActive: { backgroundColor: '#14161C' },
  chipText: { fontSize: 13, fontWeight: '700', color: '#4B5563' },
  adjust: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  adjustText: { fontSize: 15, fontWeight: '700', color: '#14161C' },
  adjustHint: { flex: 1, fontSize: 12, color: '#9CA3AF' },
  note: { flexDirection: 'row', gap: 6, marginTop: 14, alignItems: 'flex-start' },
  noteText: { flex: 1, fontSize: 12, color: '#6B7280', lineHeight: 17 },
});
