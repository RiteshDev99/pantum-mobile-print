import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { useTabBarSpace } from '../../components/common/CustomTabBar';
import { PrinterHero } from '../../components/common/PrinterHero';
import { isUsbHostSupported } from '../../../modules/pantum-usb-host/src';
import { usePrinterConnection, type PrinterConnectionStatus } from '../../hooks/usePrinterConnection';

const CONNECTION_STEPS = ['Plugged in', 'Access allowed', 'Ready to print'];

/** How many of CONNECTION_STEPS are done for a status. */
const STEPS_DONE: Record<PrinterConnectionStatus, number> = {
  checking: 0,
  'not-connected': 0,
  'needs-permission': 1,
  ready: 3,
};

const HOW_TO = [
  { title: 'Turn the printer on', desc: 'Wait until its light is steady green.' },
  { title: 'Plug in the cable', desc: "Printer's USB cable → OTG adapter → this phone." },
  { title: 'Allow access', desc: 'When Android asks to allow Pantum Mobile, tap OK.' },
];

export default function PrinterScreen() {
  const { status, device, isRequesting, permissionError, requestPermission, refresh } = usePrinterConnection();
  const [otgSupported, setOtgSupported] = useState<boolean | null>(null);
  const tabBarSpace = useTabBarSpace();
  const stepsDone = STEPS_DONE[status];

  useEffect(() => {
    isUsbHostSupported()
      .then((r) => setOtgSupported(r.supported))
      .catch(() => setOtgSupported(null));
  }, []);

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingBottom: tabBarSpace }]} showsVerticalScrollIndicator={false}>
        <PrinterHero status={status} showGlow />

        {otgSupported === false ? (
          <View style={[styles.card, styles.warnCard]}>
            <Text style={styles.warnTitle}>This phone does not support USB OTG</Text>
            <Text style={styles.warnText}>
              The printer connects over a USB OTG cable, and this phone does not report OTG support.
            </Text>
          </View>
        ) : null}

        {/* Connection progress */}
        <View style={[styles.card, styles.firstCard]}>
          <Text style={styles.cardLabel}>CONNECTION</Text>
          <View style={styles.progressRow}>
            {CONNECTION_STEPS.map((label, i) => {
              const done = i < stepsDone;
              const current = i === stepsDone && status !== 'checking';
              return (
                <React.Fragment key={label}>
                  {i > 0 ? <View style={[styles.connector, i <= stepsDone && styles.connectorDone]} /> : null}
                  <View style={styles.progressStep}>
                    <View style={[styles.stepCircle, done && styles.stepCircleDone, current && styles.stepCircleCurrent]}>
                      {done ? (
                        <Text style={styles.stepCheck}>✓</Text>
                      ) : (
                        <Text style={[styles.stepIndex, current && styles.stepIndexCurrent]}>{i + 1}</Text>
                      )}
                    </View>
                    <Text style={[styles.stepLabel, (done || current) && styles.stepLabelActive]}>{label}</Text>
                  </View>
                </React.Fragment>
              );
            })}
          </View>

          {status === 'needs-permission' ? (
            <TouchableOpacity
              style={[styles.primaryButton, isRequesting && styles.buttonDisabled]}
              activeOpacity={0.85}
              onPress={requestPermission}
              disabled={isRequesting}
            >
              {isRequesting ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Allow access</Text>}
            </TouchableOpacity>
          ) : null}
          {status === 'not-connected' ? (
            <TouchableOpacity style={styles.secondaryButton} activeOpacity={0.8} onPress={refresh}>
              <Text style={styles.secondaryButtonText}>Check again</Text>
            </TouchableOpacity>
          ) : null}
          {permissionError ? <Text style={styles.errorText}>{permissionError}</Text> : null}
        </View>

        {/* Printer info */}
        {status === 'ready' && device ? (
          <View style={styles.tileGrid}>
            <InfoTile label="Model" value={device.productName || 'P2500-series'} />
            <InfoTile label="Connection" value="USB (OTG)" />
            <InfoTile label="Paper" value="A4" />
            <InfoTile label="Quality" value="600 dpi" />
          </View>
        ) : null}

        {/* Help while not connected */}
        {status === 'not-connected' || status === 'needs-permission' ? (
          <>
            <Text style={styles.sectionHeading}>How to connect</Text>
            <View style={styles.card}>
              {HOW_TO.map((step, i) => (
                <View key={step.title} style={[styles.howRow, i > 0 && styles.rowBorder]}>
                  <View style={styles.howNumber}>
                    <Text style={styles.howNumberText}>{i + 1}</Text>
                  </View>
                  <View style={styles.howTextCol}>
                    <Text style={styles.howTitle}>{step.title}</Text>
                    <Text style={styles.howDesc}>{step.desc}</Text>
                  </View>
                </View>
              ))}
            </View>

          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

function InfoTile({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.tile}>
      <Text style={styles.tileLabel}>{label}</Text>
      <Text style={styles.tileValue} numberOfLines={1}>
        {value}
      </Text>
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
    padding: 18,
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
    marginTop: -26,
  },
  warnCard: {
    backgroundColor: '#FFF7E6',
    borderColor: '#FDE7B0',
    marginTop: -26,
    marginBottom: 40,
  },
  warnTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#B45309',
  },
  warnText: {
    fontSize: 13,
    color: '#92400E',
    marginTop: 4,
    lineHeight: 18,
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#8A8F9E',
    letterSpacing: 0.8,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginTop: 16,
  },
  progressStep: {
    alignItems: 'center',
    width: 82,
  },
  connector: {
    flex: 1,
    height: 3,
    borderRadius: 2,
    backgroundColor: '#E5E7EB',
    marginTop: 15,
    marginHorizontal: -18,
  },
  connectorDone: {
    backgroundColor: '#10B981',
  },
  stepCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    borderWidth: 2,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepCircleDone: {
    backgroundColor: '#10B981',
    borderColor: '#10B981',
  },
  stepCircleCurrent: {
    backgroundColor: '#FFFFFF',
    borderColor: '#14161C',
  },
  stepCheck: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '900',
  },
  stepIndex: {
    fontSize: 13,
    fontWeight: '800',
    color: '#9CA3AF',
  },
  stepIndexCurrent: {
    color: '#14161C',
  },
  stepLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#9CA3AF',
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 14,
  },
  stepLabelActive: {
    color: '#14161C',
  },
  primaryButton: {
    backgroundColor: '#14161C',
    borderRadius: 14,
    paddingVertical: 15,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
  },
  buttonDisabled: {
    backgroundColor: '#555866',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  secondaryButton: {
    borderRadius: 14,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 18,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    backgroundColor: '#F9FAFB',
  },
  secondaryButtonText: {
    color: '#14161C',
    fontSize: 14,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 12,
    color: '#C62828',
    marginTop: 10,
    textAlign: 'center',
  },
  tileGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginHorizontal: 16,
    marginTop: 14,
  },
  tile: {
    width: '47.5%',
    flexGrow: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderWidth: 1,
    borderColor: '#EEF0F4',
  },
  tileLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8A8F9E',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  tileValue: {
    fontSize: 17,
    fontWeight: '800',
    color: '#14161C',
    marginTop: 6,
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: '800',
    color: '#14161C',
    marginTop: 26,
    marginHorizontal: 20,
  },
  howRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingVertical: 12,
  },
  rowBorder: {
    borderTopWidth: 1,
    borderTopColor: '#F0F1F5',
  },
  howNumber: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#14161C',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
  howNumberText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  howTextCol: {
    flex: 1,
  },
  howTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#14161C',
  },
  howDesc: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 2,
    lineHeight: 18,
  },
});
