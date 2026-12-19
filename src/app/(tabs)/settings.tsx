import React, { useState } from 'react';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity, Switch, ActivityIndicator, Alert } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import Ionicons from '@expo/vector-icons/Ionicons';
import { clearPdfThumbnails, cleanupTemporaryRasterFiles } from '../../../modules/pantum-usb-host/src';
import { usePrinterConnection } from '../../hooks/usePrinterConnection';
import { updateAppSettings, useAppSettings, type AppSettings } from '../../hooks/useAppSettings';
import { useTabBarSpace } from '../../components/common/CustomTabBar';
import { clearPrintHistory, usePrintHistory } from '../../hooks/usePrintHistory';
import { PrinterHero, HERO_OVERLAP } from '../../components/common/PrinterHero';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const SIZE_OPTIONS: { key: AppSettings['defaultScale']; title: string }[] = [
  { key: 'fit', title: 'Fit to paper' },
  { key: 'actual', title: 'Actual size' },
];

const STATUS_LABEL = {
  checking: 'Checking...',
  'not-connected': 'Not connected',
  'needs-permission': 'Needs access',
  ready: 'Connected',
} as const;

export default function SettingsScreen() {
  const { status, device } = usePrinterConnection();
  const settings = useAppSettings();
  const history = usePrintHistory();
  const [clearState, setClearState] = useState<'idle' | 'busy' | 'done'>('idle');
  const tabBarSpace = useTabBarSpace();

  const appVersion = Constants.expoConfig?.version ?? '1.0.0';

  const handleClear = async () => {
    setClearState('busy');
    await Promise.all([clearPdfThumbnails().catch(() => false), cleanupTemporaryRasterFiles().catch(() => false)]);
    setClearState('done');
  };

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: tabBarSpace }]} showsVerticalScrollIndicator={false}>
        <PrinterHero status={status} onPress={() => router.push('/printer')} />

        {/* Printing */}
        <View style={[styles.card, styles.firstCard]}>
          <Text style={styles.cardLabel}>PRINTING</Text>

          <View style={styles.row}>
            <RowIcon name="resize-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>Default size</Text>
              <Text style={styles.rowDesc}>Used when you open a PDF</Text>
            </View>
          </View>
          <View style={styles.segment}>
            {SIZE_OPTIONS.map((opt) => {
              const active = settings.defaultScale === opt.key;
              return (
                <TouchableOpacity
                  key={opt.key}
                  style={[styles.segmentItem, active && styles.segmentItemActive]}
                  activeOpacity={0.8}
                  onPress={() => updateAppSettings({ defaultScale: opt.key })}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active }}
                >
                  <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{opt.title}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={[styles.row, styles.rowBorder]}>
            <RowIcon name="copy-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>Select all pages</Text>
              <Text style={styles.rowDesc}>Start with every page selected</Text>
            </View>
            <Switch
              value={settings.selectAllPages}
              onValueChange={(v) => updateAppSettings({ selectAllPages: v })}
              trackColor={{ false: '#D1D5DB', true: '#14161C' }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* Printer */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>PRINTER</Text>
          <TouchableOpacity style={styles.row} activeOpacity={0.7} onPress={() => router.push('/printer')}>
            <RowIcon name="print-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>{device?.productName || 'Pantum P2500 series'}</Text>
              <Text style={styles.rowDesc}>
                {STATUS_LABEL[status]} • USB (OTG)
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#B0B4C0" />
          </TouchableOpacity>
          <View style={[styles.row, styles.rowBorder]}>
            <RowIcon name="document-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>Paper and quality</Text>
              <Text style={styles.rowDesc}>A4 • 600 dpi • Black and white</Text>
            </View>
          </View>
        </View>

        {/* Storage */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>STORAGE</Text>
          <View style={styles.row}>
            <RowIcon name="trash-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>Clear temporary files</Text>
              <Text style={styles.rowDesc}>
                {clearState === 'done' ? 'Done, temporary files removed' : 'Page previews and print data'}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.smallButton, clearState === 'done' && styles.smallButtonDone]}
              activeOpacity={0.8}
              onPress={handleClear}
              disabled={clearState === 'busy'}
            >
              {clearState === 'busy' ? (
                <ActivityIndicator size="small" color="#14161C" />
              ) : (
                <Text style={[styles.smallButtonText, clearState === 'done' && styles.smallButtonTextDone]}>
                  {clearState === 'done' ? 'Cleared' : 'Clear'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>

        {/* History */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>PRINT HISTORY</Text>
          <View style={styles.row}>
            <RowIcon name="stats-chart-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>Clear print history</Text>
              <Text style={styles.rowDesc}>
                {history.length === 0
                  ? 'Nothing saved yet'
                  : `${history.length} print${history.length > 1 ? 's' : ''} saved on this phone • resets Home counts`}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.smallButton, history.length === 0 && styles.smallButtonDisabled]}
              activeOpacity={0.8}
              disabled={history.length === 0}
              onPress={() =>
                Alert.alert('Clear print history?', 'Page counts and recent prints on Home will be reset.', [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Clear', style: 'destructive', onPress: clearPrintHistory },
                ])
              }
            >
              <Text style={styles.smallButtonText}>Clear</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* About */}
        <View style={styles.card}>
          <Text style={styles.cardLabel}>ABOUT</Text>
          <View style={styles.row}>
            <RowIcon name="information-circle-outline" />
            <View style={styles.rowTextCol}>
              <Text style={styles.rowTitle}>Pantum Mobile</Text>
              <Text style={styles.rowDesc}>Version {appVersion}</Text>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function RowIcon({ name }: { name: IoniconName }) {
  return (
    <View style={styles.rowIcon}>
      <Ionicons name={name} size={19} color="#14161C" />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: '#F8F9FB',
  },
  scrollContent: {
    paddingBottom: 32,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
    marginHorizontal: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: '#EEF0F4',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  firstCard: {
    marginTop: HERO_OVERLAP,
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#8A8F9E',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
  },
  rowBorder: {
    borderTopWidth: 1,
    borderTopColor: '#F0F1F5',
  },
  rowIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  rowTextCol: {
    flex: 1,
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
  segment: {
    flexDirection: 'row',
    backgroundColor: '#F1F2F5',
    borderRadius: 14,
    padding: 4,
    marginBottom: 12,
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 11,
    alignItems: 'center',
  },
  segmentItemActive: {
    backgroundColor: '#14161C',
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#6B7280',
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  smallButton: {
    minWidth: 76,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
  },
  smallButtonDisabled: {
    opacity: 0.4,
  },
  smallButtonDone: {
    backgroundColor: '#ECFDF5',
    borderColor: '#D1FAE5',
  },
  smallButtonText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#14161C',
  },
  smallButtonTextDone: {
    color: '#047857',
  },
});
