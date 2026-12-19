import React, { useState } from 'react';
import { StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

/** Small grey tag for features that are shown but not built yet. */
export function SoonBadge({ dark = false }: { dark?: boolean }) {
  return (
    <View style={[styles.soon, dark && styles.soonDark]}>
      <Text style={[styles.soonText, dark && styles.soonTextDark]}>SOON</Text>
    </View>
  );
}

function RowIcon({ name }: { name: IoniconName }) {
  return (
    <View style={styles.rowIcon}>
      <Ionicons name={name} size={18} color="#14161C" />
    </View>
  );
}

function Segmented({
  options,
  value,
  onChange,
  disabled = false,
}: {
  options: string[];
  value: string;
  onChange?: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.segment}>
      {options.map((o) => (
        <TouchableOpacity
          key={o}
          style={[styles.segmentItem, o === value && styles.segmentItemActive]}
          disabled={disabled || !onChange}
          onPress={() => onChange?.(o)}
          activeOpacity={0.8}
        >
          <Text style={[styles.segmentText, o === value && styles.segmentTextActive]}>{o}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export const MAX_COPIES = 20;

export type PrintQuality = 'text' | 'photo';

/**
 * Copies, both-sides printing and the extra options under "More options".
 * Copies and quality work; the rest is a preview, shown but disabled until it works.
 */
export function PrintOptionsCard({
  copies,
  onCopiesChange,
  quality,
  onQualityChange,
  disabled = false,
}: {
  copies: number;
  onCopiesChange: (copies: number) => void;
  quality: PrintQuality;
  onQualityChange: (quality: PrintQuality) => void;
  /** True while printing: options cannot change mid-job. */
  disabled?: boolean;
}) {
  const canLess = !disabled && copies > 1;
  const canMore = !disabled && copies < MAX_COPIES;
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <View style={styles.card}>
      {/* Copies */}
      <View style={styles.row}>
        <RowIcon name="copy-outline" />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>Copies</Text>
          <Text style={styles.rowDesc}>
            {copies > 1 ? `${copies} full sets, one after another` : 'Print the same pages more than once'}
          </Text>
        </View>
        <View style={styles.stepper}>
          <TouchableOpacity
            style={[styles.stepButton, !canLess && styles.stepButtonOff]}
            onPress={() => onCopiesChange(copies - 1)}
            disabled={!canLess}
            accessibilityLabel="Fewer copies"
          >
            <Ionicons name="remove" size={16} color={canLess ? '#14161C' : '#C4C8D0'} />
          </TouchableOpacity>
          <Text style={styles.stepValue}>{copies}</Text>
          <TouchableOpacity
            style={[styles.stepButton, !canMore && styles.stepButtonOff]}
            onPress={() => onCopiesChange(copies + 1)}
            disabled={!canMore}
            accessibilityLabel="More copies"
          >
            <Ionicons name="add" size={16} color={canMore ? '#14161C' : '#C4C8D0'} />
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.divider} />

      {/* Both sides */}
      <View style={[styles.row, styles.disabled]}>
        <RowIcon name="swap-vertical-outline" />
        <View style={styles.rowText}>
          <View style={styles.titleLine}>
            <Text style={styles.rowTitle}>Print on both sides</Text>
            <SoonBadge />
          </View>
          <Text style={styles.rowDesc}>Odd pages first, then flip the paper</Text>
        </View>
        <Switch value={false} disabled trackColor={{ false: '#E5E7EB', true: '#14161C' }} />
      </View>

      <View style={styles.divider} />

      {/* Quality */}
      <View style={styles.row}>
        <RowIcon name="contrast-outline" />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle}>Quality</Text>
          <Text style={styles.rowDesc}>
            {quality === 'photo' ? 'Grey shades as fine dots, for pictures' : 'Sharp black and white, for text'}
          </Text>
        </View>
      </View>
      <View style={styles.qualitySegment}>
        <Segmented
          options={['Text', 'Photo']}
          value={quality === 'photo' ? 'Photo' : 'Text'}
          onChange={(v) => onQualityChange(v === 'Photo' ? 'photo' : 'text')}
          disabled={disabled}
        />
      </View>

      <View style={styles.divider} />

      {/* More options */}
      <TouchableOpacity style={styles.moreRow} activeOpacity={0.7} onPress={() => setMoreOpen((v) => !v)}>
        <Ionicons name="options-outline" size={18} color="#4B5563" />
        <Text style={styles.moreText}>More options</Text>
        <Ionicons name={moreOpen ? 'chevron-up' : 'chevron-down'} size={18} color="#9CA3AF" />
      </TouchableOpacity>

      {moreOpen ? (
        <View style={[styles.moreBody, styles.disabled]}>
          <View style={styles.optionBlock}>
            <View style={styles.titleLine}>
              <Text style={styles.optionLabel}>Darkness</Text>
              <SoonBadge />
            </View>
            <Segmented options={['Lighter', 'Normal', 'Darker']} value="Normal" />
          </View>
          <View style={styles.optionBlock}>
            <View style={styles.titleLine}>
              <Text style={styles.optionLabel}>Pages per sheet</Text>
              <SoonBadge />
            </View>
            <Segmented options={['1', '2', '4']} value="1" />
            <Text style={styles.optionHint}>Fit several pages on one sheet to save paper</Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    marginHorizontal: 16,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: '#EEF0F4',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  disabled: {
    opacity: 0.55,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
  },
  rowIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: {
    flex: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#14161C',
  },
  rowDesc: {
    fontSize: 12,
    color: '#6B7280',
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: '#F0F1F5',
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 3,
  },
  stepButton: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepButtonOff: {
    backgroundColor: 'transparent',
  },
  stepValue: {
    minWidth: 28,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '800',
    color: '#14161C',
  },
  qualitySegment: {
    paddingBottom: 12,
  },
  moreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 14,
  },
  moreText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: '#4B5563',
  },
  moreBody: {
    paddingBottom: 12,
    gap: 16,
  },
  optionBlock: {
    gap: 8,
  },
  optionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#14161C',
  },
  optionHint: {
    fontSize: 12,
    color: '#9CA3AF',
  },
  segment: {
    flexDirection: 'row',
    backgroundColor: '#F3F4F6',
    borderRadius: 12,
    padding: 3,
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  segmentItemActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 1,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },
  segmentTextActive: {
    color: '#14161C',
  },
  soon: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#EEF0F4',
  },
  soonDark: {
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  soonText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#6B7280',
    letterSpacing: 0.6,
  },
  soonTextDark: {
    color: '#D1D5DB',
  },
});
