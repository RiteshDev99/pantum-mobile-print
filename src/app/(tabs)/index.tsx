import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTabBarSpace } from '../../components/common/CustomTabBar';
import { PrinterHero, HERO_OVERLAP } from '../../components/common/PrinterHero';
import { usePrinterConnection } from '../../hooks/usePrinterConnection';
import { computeStats, usePrintHistory } from '../../hooks/usePrintHistory';
import { SoonBadge } from '../../components/print/PrintOptionsCard';

type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

const currentTime = () => Date.now();

export default function HomeScreen() {
  const router = useRouter();
  const { status } = usePrinterConnection();
  const tabBarSpace = useTabBarSpace();
  const history = usePrintHistory();

  // "Now" decides which day is "today"; refresh it when the tab opens and every minute.
  const [now, setNow] = useState(currentTime);
  useFocusEffect(
    useCallback(() => {
      setNow(currentTime());
    }, []),
  );
  useEffect(() => {
    const id = setInterval(() => setNow(currentTime()), 60000);
    return () => clearInterval(id);
  }, []);

  const stats = computeStats(history, now);
  const maxDay = Math.max(1, ...stats.last7Days.map((d) => d.pages));

  const avgPages = stats.totalJobs > 0 ? (stats.totalPages / stats.totalJobs).toFixed(1) : '0';

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: tabBarSpace }}
        showsVerticalScrollIndicator={false}
      >
        <PrinterHero status={status} onPress={() => router.push('/printer')} />

        <View style={styles.content}>
          {/* Main action */}
          <TouchableOpacity
            style={[styles.card, styles.ctaCard]}
            activeOpacity={0.9}
            onPress={() => router.push({ pathname: '/documents', params: { pick: '1' } })}
          >
            <View style={styles.ctaBlobBig} />
            <View style={styles.ctaBlobSmall} />
            <View style={styles.flex1}>
              <View style={styles.ctaTag}>
                <View style={styles.ctaTagDot} />
                <Text style={styles.ctaTagText}>QUICK PRINT</Text>
              </View>
              <Text style={styles.ctaTitle}>Print a PDF</Text>
              <Text style={styles.ctaDesc}>Pick pages, set the size and print in one tap.</Text>
              <View style={styles.ctaButton}>
                <Text style={styles.ctaButtonText}>Choose PDF</Text>
                <Ionicons name="arrow-forward" size={16} color="#FFFFFF" />
              </View>
            </View>
            <View style={styles.ctaArt}>
              <View style={[styles.ctaPaper, styles.ctaPaperBack]} />
              <View style={[styles.ctaPaper, styles.ctaPaperFront]}>
                <View style={[styles.ctaLine, styles.ctaLineShort]} />
                <View style={styles.ctaLine} />
                <View style={styles.ctaLine} />
                <View style={[styles.ctaLine, styles.ctaLineMid]} />
                <View style={styles.ctaLine} />
                <View style={styles.ctaPdf}>
                  <Text style={styles.ctaPdfText}>PDF</Text>
                </View>
              </View>
            </View>
          </TouchableOpacity>

          {/* More ways to print */}
          <View style={styles.quickRow}>
            <View style={[styles.card, styles.quickTile]}>
              <View style={styles.quickIcon}>
                <Ionicons name="scan-outline" size={18} color="#14161C" />
              </View>
              <View style={styles.flex1}>
                <View style={styles.quickTitleRow}>
                  <Text style={styles.quickTitle}>Scan</Text>
                  <SoonBadge />
                </View>
                <Text style={styles.quickDesc} numberOfLines={1}>
                  Paper to print
                </Text>
              </View>
            </View>
            <TouchableOpacity
              style={[styles.card, styles.quickTile, styles.quickTileOn]}
              activeOpacity={0.85}
              onPress={() => router.push({ pathname: '/documents', params: { pick: 'photo' } })}
            >
              <View style={styles.quickIcon}>
                <Ionicons name="image-outline" size={18} color="#14161C" />
              </View>
              <View style={styles.flex1}>
                <Text style={styles.quickTitle}>Photo</Text>
                <Text style={styles.quickDesc} numberOfLines={1}>
                  From gallery
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={16} color="#9CA3AF" />
            </TouchableOpacity>
          </View>

          {/* Counts */}
          <View style={styles.statsRow}>
            <View style={[styles.statCard, styles.statCardDark]}>
              <View style={[styles.statIcon, styles.statIconDark]}>
                <Ionicons name="print" size={16} color="#14161C" />
              </View>
              <Text style={[styles.statValue, styles.textWhite]}>{stats.totalPages}</Text>
              <Text style={[styles.statLabel, styles.textLight]}>Pages printed</Text>
              <Text style={[styles.statHint, styles.textMuted]}>All time</Text>
            </View>
            <View style={styles.statCard}>
              <View style={styles.statIcon}>
                <Ionicons name="documents-outline" size={16} color="#14161C" />
              </View>
              <Text style={styles.statValue}>{stats.totalJobs}</Text>
              <Text style={styles.statLabel}>Documents</Text>
              <Text style={styles.statHint}>{avgPages} pages each on avg.</Text>
            </View>
          </View>
          <View style={styles.statsRow}>
            <MiniStat icon="today-outline" value={stats.todayPages} label="Pages today" />
            <MiniStat icon="calendar-outline" value={stats.weekPages} label="Last 7 days" />
          </View>

          {/* Last 7 days */}
          <View style={[styles.card, styles.chartCard]}>
            <View style={styles.chartHeader}>
              <Text style={styles.cardTitle}>Last 7 days</Text>
              <Text style={styles.cardMeta}>
                {stats.weekPages} page{stats.weekPages === 1 ? '' : 's'}
              </Text>
            </View>
            <View style={styles.chart}>
              {stats.last7Days.map((d, i) => (
                <View key={i} style={styles.chartCol}>
                  <Text style={[styles.chartValue, d.pages === 0 && styles.chartValueZero]}>{d.pages}</Text>
                  <View style={styles.chartTrack}>
                    <View
                      style={[
                        styles.chartBar,
                        d.isToday && styles.chartBarToday,
                        d.pages === 0 && styles.chartBarZero,
                        { height: d.pages === 0 ? 3 : `${Math.max(8, (d.pages / maxDay) * 100)}%` },
                      ]}
                    />
                  </View>
                  <Text style={[styles.chartLabel, d.isToday && styles.chartLabelToday]}>
                    {d.isToday ? 'Today' : d.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

function MiniStat({ icon, value, label }: { icon: IoniconName; value: number; label: string }) {
  return (
    <View style={[styles.statCard, styles.miniCard]}>
      <View style={styles.statIcon}>
        <Ionicons name={icon} size={16} color="#14161C" />
      </View>
      <View style={styles.flex1}>
        <Text style={styles.miniValue}>{value}</Text>
        <Text style={styles.statLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  quickRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 12,
  },
  quickTile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    opacity: 0.75,
  },
  quickTileOn: {
    opacity: 1,
  },
  quickIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  quickTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#14161C',
  },
  quickDesc: {
    fontSize: 11,
    color: '#6B7280',
    marginTop: 1,
  },
  ctaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 18,
    overflow: 'hidden',
  },
  ctaBlobBig: {
    position: 'absolute',
    right: -50,
    top: -60,
    width: 190,
    height: 190,
    borderRadius: 95,
    backgroundColor: '#F3F4F6',
  },
  ctaBlobSmall: {
    position: 'absolute',
    right: 70,
    bottom: -40,
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#F7F8FA',
  },
  ctaTag: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: '#F3F4F6',
  },
  ctaTagDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#E53935',
  },
  ctaTagText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#4B5563',
    letterSpacing: 0.8,
  },
  ctaTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#14161C',
    marginTop: 10,
    letterSpacing: -0.3,
  },
  ctaDesc: {
    fontSize: 13,
    color: '#6B7280',
    marginTop: 4,
    lineHeight: 18,
    paddingRight: 6,
  },
  ctaButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 8,
    marginTop: 14,
    backgroundColor: '#14161C',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 16,
  },
  ctaButtonText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  ctaArt: {
    width: 104,
    height: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaPaper: {
    position: 'absolute',
    width: 66,
    height: 88,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#E3E5EA',
  },
  ctaPaperBack: {
    backgroundColor: '#ECEEF2',
    transform: [{ rotate: '-12deg' }, { translateX: -12 }],
  },
  ctaPaperFront: {
    transform: [{ rotate: '7deg' }, { translateX: 8 }],
    paddingHorizontal: 10,
    paddingTop: 12,
    gap: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 4,
  },
  ctaLine: {
    height: 4,
    borderRadius: 2,
    backgroundColor: '#E5E7EB',
  },
  ctaLineShort: {
    width: '55%',
    backgroundColor: '#C9CCD3',
  },
  ctaLineMid: {
    width: '75%',
  },
  ctaPdf: {
    position: 'absolute',
    right: -12,
    bottom: 10,
    backgroundColor: '#E53935',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  ctaPdfText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  screen: {
    flex: 1,
    backgroundColor: '#F8F9FB',
  },
  scrollView: {
    flex: 1,
  },
  flex1: {
    flex: 1,
  },
  content: {
    paddingHorizontal: 16,
    marginTop: HERO_OVERLAP,
    gap: 12,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#EEF0F4',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  statCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: '#EEF0F4',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.06,
    shadowRadius: 12,
    elevation: 3,
  },
  statCardDark: {
    backgroundColor: '#14161C',
    borderColor: '#14161C',
  },
  statIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  statIconDark: {
    backgroundColor: '#FFFFFF',
  },
  statValue: {
    fontSize: 24,
    fontWeight: '800',
    color: '#14161C',
    marginTop: 8,
    letterSpacing: -0.5,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#4B5563',
  },
  statHint: {
    fontSize: 11,
    color: '#9CA3AF',
    marginTop: 2,
  },
  textWhite: {
    color: '#FFFFFF',
  },
  textLight: {
    color: '#E5E7EB',
  },
  textMuted: {
    color: '#8A8F9E',
  },
  miniCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
  },
  miniValue: {
    fontSize: 18,
    fontWeight: '800',
    color: '#14161C',
  },
  chartCard: {
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  chartHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#14161C',
  },
  cardMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: '#9CA3AF',
  },
  chart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: 104,
  },
  chartCol: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
  },
  chartValue: {
    fontSize: 10,
    fontWeight: '700',
    color: '#4B5563',
    marginBottom: 4,
  },
  chartValueZero: {
    color: '#D1D5DB',
  },
  chartTrack: {
    flex: 1,
    width: 16,
    justifyContent: 'flex-end',
  },
  chartBar: {
    width: '100%',
    borderRadius: 5,
    backgroundColor: '#C9CCD3',
  },
  chartBarToday: {
    backgroundColor: '#14161C',
  },
  chartBarZero: {
    backgroundColor: '#EEF0F4',
  },
  chartLabel: {
    fontSize: 10,
    fontWeight: '600',
    color: '#9CA3AF',
    marginTop: 6,
  },
  chartLabelToday: {
    color: '#14161C',
    fontWeight: '800',
  },
});
